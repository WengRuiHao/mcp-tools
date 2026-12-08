import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { getTicketsIndexFile } from "./config-store.js";
import { readJsonFile, updateJsonFile, withFileLock, writeJsonFileAtomic } from "./atomic-store.js";
import { resolveHttpBridgePort } from "./http-bridge-config.js";
import { getBridgeToken } from "./bridge-token.js";
import { CREDENTIAL_PATTERN } from "./sensitive-patterns.js";
import { getSvnReportData, type SvnReportData, type SvnWorkCopySummary, type WcEntry } from "./svn-workcopy-bridge.js";
import { resolveSasdConfig } from "./project-registry.js";
import { getStageOrder, type WorkflowSnapshot } from "./workflow/stage-order.js";
import type { WorkItemProgress } from "./workflow/work-item-progress.js";
import { buildSvnEditLink, renderSvnEditSection, type SvnEditLink } from "./svn-edit-link.js";

export interface TicketSummaries {
  analysis: string | null;
  implementation: string | null;
  verification: string | null;
  /** 測試工程師階段的精簡摘要（04-test.md）。 */
  test: string | null;
}

/**
 * 結案前「使用者自己」的實測＋程式碼品質審視結果紀錄。
 * 跟 verdict（AI 驗證師自己判定的 PASS/FAIL）是不同軸向的東西，不能混為一談。
 */
export interface ConfirmationRecord {
  /** true：這一關通過。false：這一關發現問題，需要人工決定下一步（是否重開工程師階段）。 */
  confirmed: boolean;
  confirmedAt: string;
  note: string | null;
  /** 僅 spec_confirmation 使用：true=使用者明確表示本票不需要 SD，note 為使用者原話；見 recordSpecConfirmation。 */
  sdNotRequired?: boolean;
  /** 僅非 asana-ticket workflow 的 spec_confirmation 才會寫入；Asana 票單永遠不出現此 key。 */
  confirmedBy?: "human" | "agent";
}

export interface TicketSyncState {
  /** 01-analysis.md 目前內容的雜湊。每次 write_ticket_artifact 寫 01 時更新。 */
  analysis_hash: string | null;
  /** 02-implementation.md 目前內容的雜湊。每次 write_ticket_artifact 寫 02 時更新。 */
  implementation_hash: string | null;
  /** 03-verification.md 目前內容的雜湊。每次 write_ticket_artifact 寫 03 時更新。 */
  verification_hash: string | null;
  /** 04-test.md 目前內容的雜湊。每次 write_ticket_artifact 寫 04 時更新。 */
  test_hash: string | null;
  /** 上次寫 02 時，01 的雜湊是多少（快照）——跟 analysis_hash 不一致代表 01 在那之後又被獨立改過，02 還沒對照過最新的 01。 */
  analysis_hash_at_impl_write: string | null;
  /** 上次寫 03 時，02 的雜湊是多少（快照）——跟 implementation_hash 不一致代表 02 在那之後又被獨立改過，03 還沒對照過最新的 02。 */
  implementation_hash_at_verify_write: string | null;
  /** 上次寫 04 時，03 的雜湊是多少（快照）——跟 verification_hash 不一致代表 03 在那之後又被獨立改過，04 還沒對照過最新的 03。 */
  verification_hash_at_test_write: string | null;
}

export type TestEvidenceKind = "excel" | "pdf" | "api-call" | "test-report" | "db-state";
/** 測試層級，由低到高：unit-mock（依賴皆 mock）< integration-db（連真實資料庫）< live-api（打真實運行中的服務）。 */
export type TestLevel = "unit-mock" | "integration-db" | "live-api";

/** record_test_evidence 記錄的一筆測試證據；files 內路徑皆相對於票單追蹤目錄。 */
export interface TestEvidenceRecord {
  id: string;
  featureName: string;
  fileKind: TestEvidenceKind;
  testLevel: TestLevel;
  /** 證據怎麼取得（指令、測試類別名稱等）。 */
  testSource: string | null;
  /**
   * file＝票單目錄內唯一的證據檔（相對路徑）；original＝呼叫時 sourceFile 的絕對路徑與 sha256，只供追溯、不當檔案存。
   * 舊格式（original 是備份路徑字串、另有 marked）的紀錄會在同功能＋同原檔名再次呼叫時遷移成這個結構。
   */
  files: { file: string; screenshots: string[]; original: { path: string; sha256: string } };
  usesFakeData: boolean;
  fakeDataMarked: boolean;
  /** excel 且尚無實際渲染截圖：等使用者用 Excel 截圖後補登。 */
  pendingManualScreenshot: boolean;
  recordedAt: string;
  note: string | null;
}

/** 一筆使用者決定記錄。ref／title 對應 sa-notes.md 待確認問題的編號與標題（自由決定則沒有）。 */
export interface DecisionRecord {
  n: number;
  at: string;
  question: string;
  answer: string;
  quote: string;
  source: "single" | "accept_all_suggested";
  ref?: string;
  title?: string;
}

/** 承接紀錄（status.based_on）。inherited_rows 是承接當下各文件「版本管控歷程」列數（docs 的 key 為 TableSchema/<檔名>.md）。 */
export interface BasedOnRecord {
  id: string;
  version: string;
  copied_at: string;
  source_hash: string;
  mockup_hash: string;
  /** 承接當下主要文件（01-sa.md、03-sd.md、flow.mmd、TableSchema/*.md）各自的 SHA-256；get 用來標出「與來源完全相同」的檔案。舊紀錄沒有這個欄位。 */
  file_hashes?: Record<string, string>;
  inherited_rows: { sa?: number; sd?: number; docs?: Record<string, number> };
}

export interface TicketStatus {
  /** 這張票走的 workflow id；缺省（舊票單）或 "asana-ticket" 都代表原本的 8 階段流程。刻意不放進 NEW_STATUS，舊 status.json 讀出再寫回不會多出這個 key。 */
  workflow_id?: string;
  /** 手動來源（work item）才有的選填欄位，同樣刻意不放進 NEW_STATUS：Asana 票單的 status.json 不會多出這些 key。baseline＝既有／全新系統。 */
  baseline?: "greenfield" | "brownfield";
  /** 範圍：前端／後端／兩者；SA 確認前可改，確認後鎖定。 */
  scope?: "frontend" | "backend" | "both";
  /** 是否需要 DB 設計；鎖定規則同 scope。 */
  has_db?: boolean;
  /** 高併發／高風險需求（SA 確認後鎖定）；只在 true 時才寫入，簡單需求的狀態檔不會多這個 key，同樣刻意不放進 NEW_STATUS。 */
  high_risk?: boolean;
  /** 工作項目類型：事後檢討（postmortem）、模組下線（decommission）、變更需求（change，create 帶 basedOn 時由系統寫入）才有這個 key；一般需求沒有。 */
  kind?: "postmortem" | "decommission" | "change";
  /** 下線類型要下線的模組；只有 kind 為 decommission 才有。 */
  decommission_module?: string;
  /** 事後檢討的根因層（需求／設計／模組邊界／系統）；只有 kind 為 postmortem 才有。 */
  root_cause_layer?: string;
  /** 變更需求模式（create 帶 basedOn）：承接自哪個工作項目、承接當下的版本與各文件版本管控歷程列數、來源文件雜湊（判斷有沒有改過）、mockup 雜湊（確認時提示有無變更）。選填，不放進 NEW_STATUS。 */
  based_on?: BasedOnRecord;
  /** 最終驗收通過的承接案編號：本工作項目的規格已被新項目取代（deliver 拒絕輸出、索引提示）。選填，不放進 NEW_STATUS。 */
  superseded_by?: string;
  /** 工作項目已放棄（abandon）：時間與原因；沒放棄就沒有這個 key，簡單需求的狀態檔不受影響。 */
  abandoned?: { at: string; reason: string };
  /** 本工作項目確認過的跨模組請求受理／拒絕紀錄（最近 50 筆）：誰（對象模組負責人）、依據使用者哪句話；沒有就沒有這個 key。 */
  request_decisions?: Array<{ at: string; request: string; from: string | null; to: string; owner: string; quote: string }>;
  /** 本需求宣告會動到的模組（專案開了 multiModule 才有）；沒宣告就沒有這個 key。 */
  modules?: string[];
  /** 本需求依賴的其他工作項目編號（同專案、專案開了 multiModule 才有）；沒宣告就沒有這個 key。 */
  depends_on?: string[];
  /** 本工作項目寫過哪些專案層文件（最近 50 筆）；沒寫過就沒有這個 key，簡單需求的狀態檔不受影響。 */
  project_doc_changes?: Array<{ doc: string; at: string; sha256: string }>;
  /** 畫面風格來源（mockup 確認前可改）。沿用現有／換新／全新有規範／全新待選；同樣刻意不放進 NEW_STATUS。 */
  style_source?: "existing" | "redesign" | "new-guided" | "new-select";
  /** 全新待選風格（new-select）在 mockup-confirm 確認時使用者選定的風格檔名（sa-mockup/ 內的 style-*.html）；其餘候選移到 sa-mockup/_candidates/。選填，不放進 NEW_STATUS。 */
  selected_style?: string;
  /** AI 審查員核准被升級給使用者的紀錄（關卡 id → 申報項目與理由）；關卡有了決定就清除。選填，不放進 NEW_STATUS。 */
  review_escalations?: Record<string, { at: string; declared: string[]; reasons: string }>;
  /** 技術來源（技術確認前可改）。沿用現有／換技術／全新有規範／全新待選；同樣刻意不放進 NEW_STATUS。 */
  tech_source?: "existing" | "change" | "new-guided" | "new-select";
  /** 建立時存下的 workflow 階段順序與角色清單快照，日後內建定義改了不影響進行中的項目。 */
  workflow_snapshot?: WorkflowSnapshot;
  /** 技術選型師交件時偵測 tech-stack.md 是否含「候選方案」（需要使用者做技術決定）；true 時即使技術來源為沿用現有，tech-confirm 也必須由使用者確認。選填，不放進 NEW_STATUS。 */
  tech_has_candidates?: boolean;
  /** 需求修改歷程（update_requirement 寫入）：時間、使用者原話、舊需求前 200 字摘要。選填，不放進 NEW_STATUS。 */
  requirement_history?: { at: string; quote: string; previous_summary: string }[];
  /** 使用者決定記錄（record_decision 寫入）：待確認問題或其他決定的答案與使用者原話；同一問題再記會取代舊的。選填，不放進 NEW_STATUS。 */
  decisions?: DecisionRecord[];
  /** 手動來源逐角色／逐關卡進度（選填，不放進 NEW_STATUS，Asana 票單的 status.json 不會多出這個 key）。 */
  work_item_progress?: WorkItemProgress;
  /** 角色 done／write 通過檢查時記下的文字產出檔 SHA-256（角色 id → 相對路徑 → 雜湊），done 時用來偵測沒經過 write 的外部改檔（問題 80）。選填，不放進 NEW_STATUS。 */
  deliverable_hashes?: Record<string, Record<string, string>>;
  /** SA／SD／資料表結構文件（docs，key 為 TableSchema/<檔名>.md，含系統 ER 圖）第一次 write 時「版本管控歷程」的列數（之後同一工作項目內不得新增版次列；列數變少時下修）。選填，不放進 NEW_STATUS。 */
  version_row_baseline?: { sa?: number; sd?: number; docs?: Record<string, number> };
  stage: "new" | "snapshot" | "project_dir_confirmed" | "analyzed" | "sd_drafted" | "implemented" | "verified" | "tested";
  project_dir: string | null;
  /** 這張票所屬的 Asana 專案「全名稱」（未消毒過的原始字串）。get_ticket_snapshot 時自動記錄，供任何單張票的狀態異動事後局部重建 PENDING_HUMAN_ACTIONS.html 用（見 syncPendingActionsReport/listTicketsUnderProject），不需要呼叫端每次額外傳遞或記得重新呼叫 list_pending_tickets。 */
  project_name: string | null;
  /** 這張票所屬 Asana 專案的 gid；get_ticket_snapshot 帶 projectGid 時記錄。用來精準查該專案的 SA/SD 與自動化測試設定（舊票單為 null，要等下次 snapshot 才會補上）。 */
  project_gid: string | null;
  /** 這張票在 Asana 上的顯示名稱（task.name）。get_ticket_snapshot 時自動記錄，同上用途——讓局部重建 PENDING_HUMAN_ACTIONS.html 不需要重新查 Asana 就能顯示票名。 */
  name: string | null;
  /** 上次抓取時 Asana 這張票的指派人 gid（task.assignee?.gid），沒有指派人是 null。get_ticket_snapshot 時自動記錄。用途：判斷「Asana 內容已被異動，待重新確認」這個提醒該不該冒出來——只有指派人剛好是這個 pipeline 帳號本人時，才代表有人是刻意指派這張票要（重新）處理，用來過濾掉「內容雖然變了、但根本沒指派給這個帳號」這種不需要現在關注的雜訊。 */
  last_seen_assignee_gid: string | null;
  /** 上次抓取時 Asana 這張票的 task.completed。get_ticket_snapshot 時自動記錄。用途：syncPendingActionsReport 局部重建 PENDING_HUMAN_ACTIONS.html 時，只能看本機已追蹤票單、無法像 list_pending_tickets 那樣即時查 Asana board 排除已完成的任務——這個欄位是替代方案，true 的票單會整張從局部重建結果排除，避免專案裡歷年累積、Asana 上早就標記完成的舊票單無限期在報告裡復活。預設 false（還沒被新版程式碼碰過的舊票單，要等下次 get_ticket_snapshot 才會補上真實值）。 */
  last_seen_completed: boolean;
  verdict: "PASS" | "FAIL" | null;
  sasd_checked: boolean;
  sasd_info: string | null;
  history: { stage: string; at: string }[];
  /** 上次寫入 ticket.md 時，票單「描述+留言」內容的雜湊值。用來判斷 Asana 上的票單內容是否真的變了（跟 modified_at 不同，modified_at 連指派人、到期日變動都會跳，不夠精準）。 */
  content_hash: string | null;
  /** 上次寫入 ticket.md 時 Asana 回傳的 task.modified_at，給 list_pending_tickets 做便宜的初篩用（不用整份重抓比對 hash）。 */
  last_seen_modified_at: string | null;
  /** true 代表這張票已經有 analyzed/implemented/verified 之類的既有進度，但 Asana 上的內容後來又變了，需要重新走一次分析——即使 verdict 曾經是 PASS 也一樣。分析師重新寫入 01-analysis.md 後會自動清掉。 */
  needs_reanalysis: boolean;
  /**
   * true 代表使用者在 PENDING_HUMAN_ACTIONS.html 上主動勾了「請 AI 優先重新確認」——跟 needs_reanalysis
   * 是不同軸向：needs_reanalysis 是 AI 自己比對雜湊偵測到內容真的變了；這個欄位純粹是使用者的請求，
   * 不代表內容真的變了（也可能是使用者自己不確定、想保險起見要求 AI 主動去查一次）。任何一次
   * get_ticket_snapshot 真的被呼叫（不管結果是不是真的偵測到變動）就會清掉，代表請求已經被兌現。
   * 因為 bridge 只能做純資料操作、沒有 LLM 能力，這個欄位本身不會觸發任何分析——真正的處理要等下一個
   * 呼叫 list_pending_tickets 的 AI（不限定廠牌）看到並主動處理。
   */
  human_requested_reanalysis: boolean;
  /** 分析師/工程師/驗證師各自產出的精簡摘要（2-4 條重點，非全文），供接手的 session/AI 用 get_ticket_status 就能低成本掌握進度，不必每次都整份讀 01/02/03 全文。 */
  summaries: TicketSummaries;
  /** 結案前唯一一關人類確認：使用者自己的實測＋程式碼品質審視結果。null = 尚未確認（不管 verdict 是不是 PASS，都還不算真正結案）。見 recordConfirmation。 */
  confirmation: ConfirmationRecord | null;
  /** 只有 sdMode 是 "self-generated" 的專案才會用到：規格撰寫者產出/更新 SD 草稿、推進到 "sd_drafted" 階段後，使用者對這份草稿的確認結果。null = 尚未表態，工程師階段不能開始寫程式碼。confirmed: false 代表使用者打回這份草稿，重新推進到 "sd_drafted"（重新呼叫 advance_ticket_stage）會自動清空這裡，等待下一輪確認。見 recordSpecConfirmation。 */
  spec_confirmation: ConfirmationRecord | null;
  /** 驗證師判 FAIL 時判斷的根因：分析方向本身錯了，還是單純實作沒做到位。PASS 或還沒判定時是 null。供下一輪處理這張票時決定要自動跳回工程師還是分析師（見 advanceStage 的自動維護邏輯）。 */
  verifier_root_cause: "analysis" | "implementation" | null;
  /** 連續 FAIL 次數的機械式安全閥——不是給 AI 自己心算的東西，由 advanceStage 在 verdict 有值時自動維護：FAIL +1，PASS 歸零。達到門檻（見 needsHumanReview）時不該再自動重跑，要停下來問使用者。 */
  consecutive_fail_count: number;
  /** 工程師階段宣告的「需要使用者手動處理」事項（例如產出的 SQL 只能交由使用者到 Database 工具手動執行、後台程式代號/選單需自行設定）。write_ticket_artifact 寫 02-implementation.md 時必填（可以是空陣列，代表明確確認這次沒有）——不能讓這種一次性提醒被埋在自由文字裡、換個 session 就找不到。 */
  implementation_manual_actions: string[];
  /** 驗證師階段宣告/補充的「需要使用者手動處理」事項，語意同上，write_ticket_artifact 寫 03-verification.md 時必填。跟 implementation_manual_actions 是分開累積、不互相覆蓋——工程師交代的事項不會因為驗證師沒有重複提到就消失。 */
  verification_manual_actions: string[];
  /** 測試工程師階段宣告的「需要使用者手動處理」事項——主要就是 needs_manual_check 分類的測試項目（AI 沒有精確依據判定 PASS/FAIL、只能列出來提醒使用者親自確認的項目，例如報表版面視覺比對、老 IE 實際渲染），write_ticket_artifact 寫 04-test.md 時必填。跟另外兩份 manual_actions 一樣獨立累積、不互相覆蓋。 */
  test_manual_actions: string[];
  /** record_test_evidence 記錄的測試證據（每張票都要有，write_ticket_artifact 寫 04-test.md 與 advance_ticket_stage tested 會檢查）。 */
  test_evidence: TestEvidenceRecord[];
  /** 寫 04-test.md 時宣告這次測試有沒有產出 Excel/PDF；true 時要求至少 1 筆 excel/pdf 證據。null＝尚未宣告。 */
  test_produces_office_files: boolean | null;
  /** 寫 04-test.md 時宣告的整體測試層級（必須等於證據中最高層級）；null＝尚未宣告。 */
  test_level: TestLevel | null;
  /** 01/02/03/04 四份文件彼此之間是否同步（跟 content_hash/needs_reanalysis 是不同軸向：那組管「票單原文 vs 追蹤系統」，這組管「追蹤系統內部四份文件互相」）。 */
  sync: TicketSyncState;
}

/** Formats the current local time as "yyyy-MM-dd HH:mm:ss" (24-hour), used for history timestamps. */
function nowIso(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const STAGE_ORDER: TicketStatus["stage"][] = ["new", "snapshot", "project_dir_confirmed", "analyzed", "sd_drafted", "implemented", "verified", "tested"];

function sanitizeSegment(raw: string, maxLen = 60): string {
  const cleaned = raw
    .trim()
    .replace(/[\/:*?"<>|]/g, " ")
    .replace(/\s+/g, "_")
    .slice(0, maxLen)
    .replace(/[._]+$/, ""); // Windows 資料夾名稱結尾不能是 "."，順手去掉截斷後殘留的底線
  return cleaned || "unknown";
}

// Asana 標題通常比業務單號長，給比預設更寬的上限，避免標題尾巴（例如「前端開發與SQ」）被截掉、同鏈子任務看起來一樣
const TITLE_SEGMENT_MAX_LEN = 80;

const CLAUDE_MD_MARKER_START = "<!-- asana-pipeline-mcp:tracking-note:start -->";
const CLAUDE_MD_MARKER_END = "<!-- asana-pipeline-mcp:tracking-note:end -->";

const CLAUDE_MD_NOTE = `${CLAUDE_MD_MARKER_START}
## Asana pipeline 追蹤紀錄

這個專案底下的 \`.asana-pipeline/\` 目錄，是 dev-pipeline-mcp 自動處理 Asana 票單時建立的追蹤紀錄，跟這個專案本身的程式碼無關，純粹是紀錄檔案。

結構：\`.asana-pipeline/<Asana 專案全名稱>/<票號，沒有業務單號時用 Asana 標題>/\`（子任務會巢狀掛在父票號底下，層數不限）。每張票的目錄裡有：
- \`ticket.md\` — 從 Asana 抓下來的票單原文（描述 + 留言）
- \`01-analysis.md\` / \`02-implementation.md\` / \`03-verification.md\` — 分析師/工程師/驗證師三個階段各自的產出
- \`status.json\` — 這張票目前處理到哪個階段、驗證結果、SA/SD 規格確認狀態等

如果你是要接手維護這個專案的 AI 或工程師，想知道「某個功能之前是不是被 AI 處理過、當初怎麼分析跟修改的」，可以直接來這裡查，不用重新問使用者一次。
${CLAUDE_MD_MARKER_END}
`;

/** Ensures <projectDir>/CLAUDE.md documents what the .asana-pipeline/ folder is, so any future AI/engineer opening this project understands it at a glance. Idempotent — won't duplicate the note on repeated calls. */
async function ensureClaudeMdNote(projectDir: string): Promise<void> {
  const claudeMdPath = path.join(projectDir, "CLAUDE.md");
  let existing = "";
  try {
    existing = await readFile(claudeMdPath, "utf-8");
  } catch {
    existing = "";
  }
  if (existing.includes(CLAUDE_MD_MARKER_START)) return;
  const updated = existing.trim().length > 0 ? `${existing.trimEnd()}\n\n${CLAUDE_MD_NOTE}` : CLAUDE_MD_NOTE;
  await writeFile(claudeMdPath, updated, "utf-8");
}

/** Returns this ticket's already-assigned tracking directory, or null if get_ticket_snapshot hasn't run for it yet. Lets callers check before deciding whether an ancestor needs to be snapshotted first. */
export async function getAssignedDir(taskGid: string): Promise<string | null> {
  const index = await readJsonFile<Record<string, string>>(getTicketsIndexFile(), {});
  return index[taskGid] ?? null;
}

/** 同一層已經有別張票用了同名資料夾（Windows 不分大小寫）就補上 taskGid 後綴避免兩張票共用一個目錄。 */
function resolveLeafName(index: Record<string, string>, taskGid: string, parentDir: string, leafName: string): string {
  const candidate = path.join(parentDir, leafName).toLowerCase();
  const taken = Object.entries(index).some(([gid, dir]) => gid !== taskGid && dir.toLowerCase() === candidate);
  return taken ? `${leafName}_${taskGid}` : leafName;
}

/**
 * Assigns (or reuses) a human-readable tracking directory for a ticket, laid
 * out INSIDE the target code project's own directory (not this MCP's install
 * folder) as `<projectDir>/.asana-pipeline/<AsanaProjectFullName>/<ticketNumber>/`,
 * or nested under its parent's directory (`.../<parentTicketNumber>/<ticketNumber>/`)
 * when `parentTaskGid` is given — mirrors Asana's own task/subtask hierarchy, to
 * arbitrary depth. Callers are responsible for ensuring the parent's own directory
 * already exists first (see get_ticket_snapshot's ancestor-chain walk in index.ts).
 *
 * The read-check-mutate-write against tickets-index.json happens as one locked
 * transaction (via updateJsonFile) so two tickets being snapshotted back-to-back
 * can't race and drop one another's index entry.
 *
 * Ticket *content* (descriptions, analysis, code-change notes) lives entirely
 * inside the project — so sharing this MCP's own codebase/install with someone
 * else never leaks any client's ticket history. Only a lightweight lookup index
 * (taskGid -> absolute folder path) stays in this MCP's own data dir; delete
 * `data/tickets-index.json` too if you want zero trace before sharing the tool.
 */
export async function assignTicketDir(
  projectDir: string,
  taskGid: string,
  projectName: string,
  ticketNumber?: string | null,
  parentTaskGid?: string | null,
  ticketTitle?: string | null
): Promise<string> {
  let resultDir = "";
  await updateJsonFile<Record<string, string>>(getTicketsIndexFile(), {}, (index) => {
    const existing = index[taskGid];
    if (existing) {
      resultDir = existing;
      return index;
    }

    // 命名優先序：業務單號 → Asana 標題 → taskGid。標題命名是為了讓人在檔案總管一眼認得是哪張票，
    // 純數字 gid 資料夾完全看不出對應哪張 Asana 票單。
    const baseLeafName = ticketNumber
      ? sanitizeSegment(ticketNumber)
      : ticketTitle?.trim()
        ? sanitizeSegment(ticketTitle, TITLE_SEGMENT_MAX_LEN)
        : sanitizeSegment(taskGid);
    let dir: string;
    if (parentTaskGid) {
      const parentDir = index[parentTaskGid];
      if (!parentDir) {
        throw new Error(
          `找不到父票單 ${parentTaskGid} 的追蹤目錄——請先對父票單呼叫過 get_ticket_snapshot（建立好它的目錄），子任務才能掛在它底下。`
        );
      }
      dir = path.join(parentDir, resolveLeafName(index, taskGid, parentDir, baseLeafName));
    } else {
      const projectRoot = path.join(projectDir, ".asana-pipeline");
      const projectFolder = path.join(projectRoot, sanitizeSegment(projectName));
      dir = path.join(projectFolder, resolveLeafName(index, taskGid, projectFolder, baseLeafName));
    }

    resultDir = dir;
    return { ...index, [taskGid]: dir };
  });

  await mkdir(resultDir, { recursive: true });
  await ensureClaudeMdNote(projectDir);
  return resultDir;
}

/**
 * 把一張票（連同巢狀掛在它底下的所有子任務）的追蹤目錄，從目前登記的 Asana 專案名稱資料夾，搬到
 * `newProjectName` 底下——修正 `get_ticket_snapshot` 第一次呼叫時 `projectName` 傳錯（例如猜測、
 * 沒對照 Asana 實際專案全名稱）留下的資料夾命名跟票單實際所屬專案對不起來的問題。
 *
 * 背景：`assignTicketDir` 是「第一次指定，永久生效」——同一個 taskGid 之後不管呼叫端再傳什麼
 * `projectName` 給 `get_ticket_snapshot`，都不會換地方（`tickets-index.json` 裡的既有紀錄優先），
 * 這是刻意設計（避免 Asana 專案改名/票單被移動專案時，既有追蹤紀錄無預警搬家、跟 git 歷史對不起來），
 * 但也代表第一次傳錯就無法用「重新呼叫 get_ticket_snapshot」自己修正——這個函式就是專門補這個缺口的
 * 顯式操作，呼叫端要自己確定新名稱是對的（例如已經用 asana_projects 查證過 Asana 實際專案全名稱）。
 *
 * 只更新 `tickets-index.json`（路徑對照表）跟受影響票單各自 `status.json` 的 `project_name` 欄位；
 * `ticket.md`/`0N-*.md` 的檔案內容本身不受影響（直接整個資料夾用 rename 搬移，內容原封不動）。
 * 呼叫端自己負責在搬移前後呼叫 `syncPendingActionsReport`，讓新舊兩個專案的 `PENDING_HUMAN_ACTIONS.html`
 * 都跟著更新（這個函式不匯入 pending-actions-sync.ts，避免循環依賴）。
 */
export async function relocateTicketDir(
  taskGid: string,
  newProjectName: string
): Promise<{ taskGid: string; oldDir: string; newDir: string; oldProjectName: string | null; movedDescendants: string[] }> {
  const oldDir = await getAssignedDir(taskGid);
  if (!oldDir) {
    throw new Error(`找不到票單 ${taskGid} 的追蹤目錄，請先呼叫 get_ticket_snapshot 建立。`);
  }

  const marker = `${path.sep}.asana-pipeline${path.sep}`;
  const markerIndex = oldDir.indexOf(marker);
  if (markerIndex === -1) {
    throw new Error(`票單 ${taskGid} 的追蹤目錄路徑異常（${oldDir}），找不到 .asana-pipeline 區段，無法安全搬移。`);
  }
  const projectDir = oldDir.slice(0, markerIndex);
  const pipelineRoot = path.join(projectDir, ".asana-pipeline");
  const relFromRoot = path.relative(pipelineRoot, oldDir);
  const segments = relFromRoot.split(path.sep).filter(Boolean);
  if (segments.length < 2) {
    throw new Error(`票單 ${taskGid} 的追蹤目錄結構異常（${oldDir}），無法安全搬移。`);
  }
  const restSegments = segments.slice(1); // 票號（＋巢狀子任務路徑），維持不變，只換最前面那層專案名稱資料夾
  const newSanitized = sanitizeSegment(newProjectName);
  const newDir = path.join(pipelineRoot, newSanitized, ...restSegments);

  if (path.resolve(newDir) === path.resolve(oldDir)) {
    throw new Error(`新專案名稱清理後（"${newSanitized}"）跟目前資料夾名稱相同，不需要搬移。`);
  }

  try {
    await access(newDir);
    throw new Error(`目的地資料夾已經存在（${newDir}），可能跟其他票單衝突，已中止搬移，請人工檢查後再試。`);
  } catch (err: any) {
    if (err.code !== "ENOENT") throw err;
  }

  await mkdir(path.dirname(newDir), { recursive: true });
  await rename(oldDir, newDir);

  const oldPrefix = oldDir + path.sep;
  const movedDescendants: string[] = [];
  await updateJsonFile<Record<string, string>>(getTicketsIndexFile(), {}, (index) => {
    const next = { ...index };
    for (const [gid, dir] of Object.entries(index)) {
      if (gid === taskGid) {
        next[gid] = newDir;
      } else if (dir.startsWith(oldPrefix)) {
        next[gid] = newDir + dir.slice(oldDir.length);
        movedDescendants.push(gid);
      }
    }
    return next;
  });

  let oldProjectName: string | null = null;
  for (const gid of [taskGid, ...movedDescendants]) {
    await updateStatus(gid, (status) => {
      if (gid === taskGid) oldProjectName = status.project_name;
      return { ...status, project_name: newProjectName };
    });
  }

  return { taskGid, oldDir, newDir, oldProjectName, movedDescendants };
}

/**
 * 記錄這張票所屬的 Asana 專案脈絡（project_dir/project_name）、顯示名稱、跟目前指派人 gid——
 * 供之後任何單張票的狀態異動（advance_ticket_stage/write_ticket_artifact/resolve_manual_action/
 * record_confirmation）在不知道 projectGid、不重新查 Asana 的情況下，也能局部重建這個專案的
 * PENDING_HUMAN_ACTIONS.html（見 index.ts 的 syncPendingActionsReport），不依賴呼叫端記得在每次
 * 異動後額外呼叫 list_pending_tickets 才能讓這份報告保持最新。
 * get_ticket_snapshot 每次都會呼叫（即使內容沒變），讓子任務、還沒走到 project_dir_confirmed
 * 階段的票單也能盡早補上這些欄位；project_dir 只在還沒被 advance_ticket_stage 明確設定過時才會
 * 由這裡補上預設值，不會覆蓋掉呼叫端已經明確確認過的值。
 */
export async function recordProjectContext(
  ticketGid: string,
  projectDir: string,
  projectName: string,
  name: string,
  assigneeGid: string | null,
  completed: boolean,
  projectGid: string | null = null
): Promise<void> {
  await updateStatus(ticketGid, (status) => ({
    ...status,
    project_dir: status.project_dir ?? projectDir,
    project_name: projectName,
    project_gid: projectGid ?? status.project_gid,
    name,
    last_seen_assignee_gid: assigneeGid,
    last_seen_completed: completed,
  }));
}

/**
 * 列出某個 Asana 專案底下，目前為止已經呼叫過 get_ticket_snapshot 的所有票單 taskGid
 * （不管是頂層票單還是巢狀子任務）。純粹比對本機 tickets-index.json 的目錄路徑前綴，不呼叫
 * Asana——這是讓單張票狀態異動後，也能低成本局部重建 PENDING_HUMAN_ACTIONS.html 的關鍵：不需要
 * 為了同步一份報告，就對 Asana 重新拉一次整個看板。
 * 代價：全新、還沒被任何一次 get_ticket_snapshot 摸過的票單不會出現在這裡——這類票單的發現仍然
 * 只能靠 list_pending_tickets 對 Asana 的完整查詢，兩者互補、不互相取代。
 */
export async function listTicketsUnderProject(projectDir: string, projectName: string): Promise<string[]> {
  const index = await readJsonFile<Record<string, string>>(getTicketsIndexFile(), {});
  const root = path.join(projectDir, ".asana-pipeline", sanitizeSegment(projectName)) + path.sep;
  return Object.entries(index)
    .filter(([, dir]) => (dir + path.sep).startsWith(root))
    .map(([taskGid]) => taskGid);
}

/**
 * Lists the Asana-project-name subfolders directly under `<projectDir>/.asana-pipeline/` — the git-hook-
 * triggered local resync (pending-actions-sync.ts's syncPendingActionsReportsForGitRoot) uses this to find
 * which project(s)' PENDING_HUMAN_ACTIONS.html need refreshing from a bare projectDir, without already
 * knowing a taskGid. Each folder name IS the sanitizeSegment()-cleaned project name; passing it back in as
 * `projectName` to listTicketsUnderProject/writePendingActionsReport is safe because sanitizeSegment is
 * idempotent (re-sanitizing an already-clean string is a no-op).
 */
export async function listTrackedProjectNames(projectDir: string): Promise<string[]> {
  const root = path.join(projectDir, ".asana-pipeline");
  try {
    const entries = await readdir(root, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch (err: any) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
}

/** Resolves a ticket's tracking directory via the index. Throws a clear error if this ticket hasn't gone through assignTicketDir yet (get_ticket_snapshot must always be called first). */
export async function resolveTicketDir(taskGid: string): Promise<string> {
  const index = await readJsonFile<Record<string, string>>(getTicketsIndexFile(), {});
  const dir = index[taskGid];
  if (!dir) {
    throw new TicketDirNotFoundError(taskGid);
  }
  await mkdir(dir, { recursive: true });
  return dir;
}

const NEW_STATUS: TicketStatus = {
  stage: "new",
  project_dir: null,
  project_name: null,
  project_gid: null,
  name: null,
  last_seen_assignee_gid: null,
  last_seen_completed: false,
  verdict: null,
  sasd_checked: false,
  sasd_info: null,
  history: [],
  content_hash: null,
  last_seen_modified_at: null,
  needs_reanalysis: false,
  human_requested_reanalysis: false,
  summaries: { analysis: null, implementation: null, verification: null, test: null },
  confirmation: null,
  spec_confirmation: null,
  verifier_root_cause: null,
  consecutive_fail_count: 0,
  implementation_manual_actions: [],
  verification_manual_actions: [],
  test_manual_actions: [],
  test_evidence: [],
  test_produces_office_files: null,
  test_level: null,
  sync: {
    analysis_hash: null,
    implementation_hash: null,
    verification_hash: null,
    test_hash: null,
    analysis_hash_at_impl_write: null,
    implementation_hash_at_verify_write: null,
    verification_hash_at_test_write: null,
  },
};

/** 以預設值為底、套用 patch 產生新的初始狀態（供手動來源建立 status.json；回傳新物件，不共用巢狀參照）。 */
export function createInitialStatus(patch: Partial<TicketStatus> = {}): TicketStatus {
  return withDefaults(patch);
}

/** 短雜湊（前 16 碼 sha256 hex），只用來比對票單內容有沒有真的變過，不需要密碼學強度。 */
export function hashTicketContent(content: string): string {
  return createHash("sha256").update(content, "utf-8").digest("hex").slice(0, 16);
}

/** 舊版 status.json（改版前寫入的）可能沒有 content_hash/summaries/sync 等新欄位，讀回來時補上預設值，避免下游對 undefined 欄位動作出錯。 */
function withDefaults(parsed: Partial<TicketStatus>): TicketStatus {
  return {
    ...NEW_STATUS,
    ...parsed,
    summaries: { ...NEW_STATUS.summaries, ...parsed.summaries },
    sync: { ...NEW_STATUS.sync, ...parsed.sync },
  };
}

/**
 * Reads status.json at `filePath`, returning a fresh NEW_STATUS if it doesn't exist yet (a brand-new
 * ticket — this is the normal, expected case). If the file DOES exist but fails to parse as JSON (e.g.
 * the process was killed mid-write before atomic writes were introduced, or the disk/filesystem
 * corrupted it), this throws instead of silently treating it as a new ticket — a corrupted tracking
 * file must never be mistaken for "no progress yet", or a ticket's real analysis/implementation/
 * verification history can vanish with no warning.
 */
async function readStatusFileRaw(filePath: string): Promise<TicketStatus> {
  let raw: string;
  try {
    raw = await readFile(filePath, "utf-8");
  } catch (err: any) {
    if (err.code === "ENOENT") return { ...NEW_STATUS };
    throw new Error(`讀取票單追蹤狀態失敗（${filePath}）：${err.message}`);
  }
  try {
    return withDefaults(JSON.parse(raw));
  } catch (err: any) {
    throw new Error(
      `票單追蹤檔案損毀，無法解析為 JSON：${filePath} —— 不會當作新票單處理，請人工檢查這個檔案（可能是寫入中途被中斷），必要時從備份或 git 歷史還原。原始錯誤：${err.message}`
    );
  }
}

export async function readStatus(ticketGid: string): Promise<TicketStatus> {
  const dir = await resolveTicketDir(ticketGid);
  return readStatusFileRaw(path.join(dir, "status.json"));
}

/**
 * Like readStatus, but never throws/creates a tracking directory for tickets that haven't been
 * snapshotted yet — returns the "new" default instead. Use this for read-only scans over many tickets
 * (e.g. list_pending_tickets) where most tickets won't have a directory yet.
 *
 * Unlike readStatus, a corrupted status.json here does NOT throw — one bad ticket shouldn't break
 * listing every other ticket in the project. It's logged to stderr instead so the corruption is at
 * least visible, and the ticket falls back to looking "new" for this listing (the real error still
 * surfaces the moment something calls readStatus/get_ticket_status on that specific ticket).
 */
export async function peekStatus(ticketGid: string): Promise<TicketStatus> {
  const index = await readJsonFile<Record<string, string>>(getTicketsIndexFile(), {});
  const dir = index[ticketGid];
  if (!dir) return { ...NEW_STATUS };
  const filePath = path.join(dir, "status.json");
  try {
    return await readStatusFileRaw(filePath);
  } catch (err: any) {
    console.error(`[dev-pipeline-mcp] peekStatus: ${err.message}`);
    return { ...NEW_STATUS };
  }
}

/** Applies a forward-only stage transition to `status`: if `stage` isn't further along than the current one, only `patch` is applied (stage/history untouched); otherwise stage advances and a history entry is appended. Pure — used inside locked read-modify-write transactions below. */
function applyStageIfForward(status: TicketStatus, stage: TicketStatus["stage"], patch: Partial<TicketStatus>): TicketStatus {
  // 以 string 陣列比較，非 Asana workflow 的階段是角色 id；TicketStatus["stage"] 的 union 維持不變。
  const order = getStageOrder(status.workflow_id, undefined, status.workflow_snapshot);
  if (order.indexOf(stage) <= order.indexOf(status.stage)) {
    return { ...status, ...patch };
  }
  return { ...status, ...patch, stage, history: [...status.history, { stage, at: nowIso() }] };
}

/**
 * Reads, mutates, and atomically writes back a ticket's status.json as one locked transaction (keyed by
 * that ticket's status.json path), so two nearly-simultaneous updates to the same ticket (e.g. a stray
 * duplicate tool call) can't race and silently drop one side's change. `mutator` must be pure — do not
 * call updateStatus/readStatus/peekStatus for the SAME ticketGid from inside it, that would deadlock
 * against the lock this function is already holding.
 */
export async function updateStatus(
  ticketGid: string,
  mutator: (status: TicketStatus) => TicketStatus | Promise<TicketStatus>
): Promise<TicketStatus> {
  const dir = await resolveTicketDir(ticketGid);
  const filePath = path.join(dir, "status.json");
  return withFileLock(filePath, async () => {
    const current = await readStatusFileRaw(filePath);
    const updated = await mutator(current);
    await writeJsonFileAtomic(filePath, updated);
    return updated;
  });
}

/**
 * 呼叫端（index.ts 的 advance_ticket_stage 工具）每次帶 verdict 更新時，這裡機械式維護兩件跟 verdict 綁在一起的事：
 * - `consecutive_fail_count`：FAIL 累加、PASS（或其他非 FAIL 值）歸零——這是安全閥，不依賴 AI 自己心算連續 FAIL 了幾輪，
 *   即使换一个完全没有上下文记忆的新 session，`needsHumanReview` 也能拿到正確答案。
 * - 清空 `confirmation`：這個人類確認是針對「上一輪程式碼/結論」表態的，新 verdict 出爐代表程式碼或結論已經
 *   更新，舊確認不能被誤認成也適用於這一輪，必須作廢逼使用者重新表態。
 * `verifier_root_cause` 本身的值仍然完全來自呼叫端傳入的 `patch`（這裡不生成，只在 verdict 不是 FAIL 時強制清空，
 * 避免殘留上一輪 FAIL 的根因標記）。
 */
export async function advanceStage(ticketGid: string, stage: TicketStatus["stage"], patch: Partial<TicketStatus> = {}): Promise<TicketStatus> {
  return updateStatus(ticketGid, (status) => {
    const finalPatch: Partial<TicketStatus> = { ...patch };
    if (patch.verdict !== undefined) {
      finalPatch.confirmation = null;
      finalPatch.consecutive_fail_count = patch.verdict === "FAIL" ? status.consecutive_fail_count + 1 : 0;
      if (patch.verdict !== "FAIL") finalPatch.verifier_root_cause = null;
    }
    // 每次（重新）推進到 sd_drafted，代表這是一份新草稿（不管是第一次寫，還是被打回後重寫）——
    // 舊的 spec_confirmation 是對上一份草稿內容表態的，一律作廢，逼使用者針對這次的新內容重新確認。
    if (stage === "sd_drafted") {
      finalPatch.spec_confirmation = null;
    }
    return {
      ...status,
      ...finalPatch,
      stage,
      history: [...status.history, { stage, at: nowIso() }],
    };
  });
}

/**
 * Like advanceStage, but never lets `stage` regress in STAGE_ORDER (any `patch` fields
 * still apply either way). Use this for stage transitions that can legitimately be
 * re-triggered on an already-further-along ticket (e.g. re-snapshotting a ticket just to
 * refresh ticket.md) — a plain advanceStage there would wipe out "verified"/PASS and make
 * the ticket look pending forever in list_pending_tickets.
 */
export async function advanceStageIfForward(ticketGid: string, stage: TicketStatus["stage"], patch: Partial<TicketStatus> = {}): Promise<TicketStatus> {
  return updateStatus(ticketGid, (status) => applyStageIfForward(status, stage, patch));
}

export interface SnapshotContentResult {
  changed: boolean;
  needsReanalysis: boolean;
  status: TicketStatus;
}

/**
 * 每次 get_ticket_snapshot 抓到票單內容時呼叫。用內容雜湊（而非 Asana 的 modified_at——那個連指派人/到期日變動都會跳，不夠精準）判斷「描述+留言」是否真的變了。
 * - 內容沒變：只更新 last_seen_modified_at（跟 list_pending_tickets 的便宜初篩同步），不動 stage/verdict/needs_reanalysis，呼叫端可以省下重寫 ticket.md、把全文塞回對話的成本。
 * - 內容變了、且這張票先前已經有 analyzed/implemented/verified 的進度：標記 needs_reanalysis=true、verdict 清空——即使原本是 PASS，也要當作還沒驗證過，逼下一次處理重新從分析師走一遍。stage 本身不變（history/舊 artifact 仍保留，方便對照修改前後差異）。
 * 整個判斷 + 寫入是單一鎖定的交易（見 updateStatus），避免跟同一張票的其他更新交錯。
 */
export async function recordSnapshotContent(
  ticketGid: string,
  content: string,
  modifiedAt: string | null
): Promise<SnapshotContentResult> {
  let changed = false;
  const updated = await updateStatus(ticketGid, (status) => {
    const newHash = hashTicketContent(content);

    if (status.content_hash === newHash) {
      changed = false;
      // 不管有沒有偵測到變動，只要真的重新抓過一次內容，使用者「請優先處理」的請求就算兌現了。
      return applyStageIfForward(status, "snapshot", { last_seen_modified_at: modifiedAt, human_requested_reanalysis: false });
    }

    changed = true;
    const order = getStageOrder(status.workflow_id, undefined, status.workflow_snapshot);
    // 非 Asana workflow 沒有 snapshot 階段（indexOf 為 -1），以 "new"（0）為基準，避免剛建立的票被當成已有進度。
    const hadPriorProgress = order.indexOf(status.stage) > Math.max(order.indexOf("snapshot"), 0);
    return applyStageIfForward(status, "snapshot", {
      content_hash: newHash,
      last_seen_modified_at: modifiedAt,
      human_requested_reanalysis: false,
      needs_reanalysis: hadPriorProgress ? true : status.needs_reanalysis,
      verdict: hadPriorProgress ? null : status.verdict,
      // 票單內容真的變了、且之前有進度：舊的人類確認一併作廢，不能讓「測過的是舊版內容」被誤認成這一版也測過。
      confirmation: hadPriorProgress ? null : status.confirmation,
      // 規格確認也是針對「上一版票單內容」推導出的規格草稿表態的，票單內容真的變了，這份確認就沒有意義了。
      spec_confirmation: hadPriorProgress ? null : status.spec_confirmation,
      // 根因標記/安全閥計數也是針對「上一版內容」算出來的，內容真的變了就沒有意義，一併歸零，不能讓舊版的連續 FAIL 次數影響新內容的判斷。
      verifier_root_cause: hadPriorProgress ? null : status.verifier_root_cause,
      consecutive_fail_count: hadPriorProgress ? 0 : status.consecutive_fail_count,
      // 舊的人工待辦事項是針對「上一版程式碼」宣告的，內容真的變了、要重新走一次實作，舊的宣告一併清空，等新一輪工程師/驗證師/測試工程師重新宣告。
      // test_manual_actions 一開始（tested 階段上線時）漏了這裡，導致內容變動後舊的測試工程師待辦會殘留、繼續出現在互動報告裡——已補上，跟另外兩份文件同一套規則。
      implementation_manual_actions: hadPriorProgress ? [] : status.implementation_manual_actions,
      verification_manual_actions: hadPriorProgress ? [] : status.verification_manual_actions,
      test_manual_actions: hadPriorProgress ? [] : status.test_manual_actions,
    });
  });
  return { changed, needsReanalysis: updated.needs_reanalysis, status: updated };
}

const ARTIFACT_SUMMARY_KEY: Record<string, keyof TicketSummaries> = {
  "01-analysis.md": "analysis",
  "02-implementation.md": "implementation",
  "03-verification.md": "verification",
  "04-test.md": "test",
};

/** write_ticket_artifact 寫入 01/02/03 全文時，順便把精簡摘要存進 status.summaries，讓之後接手的 session/AI 用 get_ticket_status 就能低成本掌握進度，不必每次都整份讀全文。寫入 01-analysis.md 時會自動清掉 needs_reanalysis（代表分析師已經針對變更後的內容重新分析過了）。 */
export async function recordArtifactSummary(ticketGid: string, filename: string, summary: string | null | undefined): Promise<void> {
  const key = ARTIFACT_SUMMARY_KEY[filename];
  if (!key || !summary) return;
  await updateStatus(ticketGid, (status) => {
    const patch: Partial<TicketStatus> = { summaries: { ...status.summaries, [key]: summary } };
    if (filename === "01-analysis.md") {
      patch.needs_reanalysis = false;
      // 分析師已經針對最新情況重新分析過，上一輪驗證師判斷的根因標記（如果有）已經處理掉了，不用再帶著跑。
      patch.verifier_root_cause = null;
      // 刻意不在這裡清空 implementation_manual_actions/verification_manual_actions：
      // 曾經清空過（假設 01 改完engineer/verifier 一定會緊接著重跑、屆時 write_ticket_artifact 寫 02/03 的必填 manualActions
      // 會自然覆蓋掉舊清單），但實際上 01 被重寫、stage 卻還停在 verified（例如只是針對 needs_reanalysis 誤觸發做複查、
      // 沒有真的重跑工程師/驗證師）的情況很常見——那樣清空只會讓真正還沒處理完的手動待辦（SQL/I18N之類）從
      // PENDING_HUMAN_ACTIONS.html 憑空消失、沒有任何機制會補回來。02/03 各自的 manualActions 本來就是各自獨立累積、
      // 下次真的重寫 02/03 時必填欄位自然會整份覆蓋成最新版，不需要靠這裡預先清空。
    }
    return { ...status, ...patch };
  });
}

const MANUAL_ACTIONS_KEY: Record<
  string,
  keyof Pick<TicketStatus, "implementation_manual_actions" | "verification_manual_actions" | "test_manual_actions">
> = {
  "02-implementation.md": "implementation_manual_actions",
  "03-verification.md": "verification_manual_actions",
  "04-test.md": "test_manual_actions",
};

export interface SensitiveManualActionHit {
  action: string;
  reasons: string[];
}

/**
 * 掃 manualActions 陣列裡有沒有夾帶完整 SQL 語句全文、憑證/連線字串——這些追蹤摘要（會被整理進
 * PENDING_HUMAN_ACTIONS.html 這種「給人快速掃過」的地方）只該留技術性描述，例如「已產出 INSERT SQL，
 * 新增 3 語系 OPTIONS_SOURCE 選項資料，待手動執行」，不該把真正的 SQL 全文、真實資料值、密碼/連線字串
 * 整段複製進去（即使這些追蹤檔案只存在本機、沒進任何 git repo，涉及銀行等客戶的人資/薪資資料還是要比照
 * 敏感資料處理原則）。只負責擋在寫入之前提醒改寫，不負責判斷「技術性描述夠不夠精簡」這種主觀問題——
 * 這是 settings.json 的 hook 管不到的地方（hook 只認得 Bash/PowerShell/Edit/Write，MCP 工具呼叫本身
 * 不會觸發任何 hook），所以直接做在寫入路徑裡，不管呼叫端是不是走 write_ticket_artifact 都躲不掉。
 */
export function detectSensitiveManualActions(actions: string[]): SensitiveManualActionHit[] {
  const sqlPattern =
    /\b(INSERT\s+INTO|UPDATE\s+\S+\s+SET|DELETE\s+FROM|SELECT\s+[\s\S]*?\bFROM\b)\b[\s\S]*?(\bVALUES\s*\(|\bSET\b|\bWHERE\b)/i;
  const credentialPattern = CREDENTIAL_PATTERN;
  const hits: SensitiveManualActionHit[] = [];
  for (const action of actions) {
    const reasons: string[] = [];
    if (sqlPattern.test(action)) reasons.push("看起來包含完整 SQL 語句全文");
    if (credentialPattern.test(action)) reasons.push("看起來包含憑證/連線字串");
    if (reasons.length > 0) hits.push({ action, reasons });
  }
  return hits;
}

/**
 * write_ticket_artifact 寫 02/03 時必填的「需要使用者手動處理」事項清單（可以是空陣列，代表明確確認這次沒有）。
 * 兩份文件各自獨立累積、互相不覆蓋——工程師交代的事項不會因為驗證師這次沒有重複提到就消失，兩邊都要看才算完整。
 * 這是刻意做成機械式必填欄位，不是選填提醒：這類一次性的人工待辦（典型例子是「已產出 SQL，僅能由使用者到
 * Database 工具手動執行」）過去只寫在 02/03 全文或聊天視窗裡，換個 session、或使用者沒仔細重讀全文就會被漏掉。
 */
export async function recordManualActions(
  ticketGid: string,
  filename: "02-implementation.md" | "03-verification.md" | "04-test.md",
  actions: string[]
): Promise<void> {
  const key = MANUAL_ACTIONS_KEY[filename];
  await updateStatus(ticketGid, (status) => ({ ...status, [key]: actions }));
}

export interface ResolveManualActionResult {
  removed: boolean;
  remaining: string[];
}

/**
 * 把 implementation_manual_actions／verification_manual_actions 裡「使用者確認已經處理完」的一項移除，
 * 其餘保留——這樣使用者只要用一句話講出哪一項做完了，呼叫端就能精準拿掉那一項，不用整份陣列重新宣告一次。
 * 用文字精確比對（前後空白會忽略），找不到完全對應的項目就不動任何東西、回傳目前完整清單，讓呼叫端核對
 * 正確文字後再試一次，不要在對不上的情況下憑印象猜測要刪哪一項。
 */
export async function resolveManualAction(
  ticketGid: string,
  filename: "02-implementation.md" | "03-verification.md" | "04-test.md",
  action: string
): Promise<ResolveManualActionResult> {
  const key = MANUAL_ACTIONS_KEY[filename];
  let removed = false;
  let remaining: string[] = [];
  await updateStatus(ticketGid, (status) => {
    const current = status[key];
    const idx = current.findIndex((a) => a.trim() === action.trim());
    if (idx === -1) {
      remaining = current;
      return status;
    }
    removed = true;
    remaining = [...current.slice(0, idx), ...current.slice(idx + 1)];
    return { ...status, [key]: remaining };
  });
  return { removed, remaining };
}

/** write_ticket_artifact 寫 02/03 時，syncNote 帶這個 sentinel 代表「明確判斷過這次不需要同步回上一階段文件」——不是省略不填，而是主動選了「沒有」這個答案。 */
export const NO_SYNC_NEEDED = "NO_SYNC_NEEDED";

export interface SyncFlags {
  /** true 代表 01-analysis.md 在上次寫 02 之後又被獨立改過，02 目前的內容還沒對照過最新的 01——換 session/AI 接手前該檢查這個。 */
  analysis_stale: boolean;
  /** true 代表 02-implementation.md 在上次寫 03 之後又被獨立改過，03 目前的結論還沒對照過最新的 02。 */
  implementation_stale: boolean;
  /** true 代表 03-verification.md 在上次寫 04 之後又被獨立改過，04 目前的測試結論還沒對照過最新的 03。 */
  verification_stale: boolean;
}

/** 只在下游階段已經至少寫過一次（有快照可比對）時才可能是 true——下游階段還沒開始寫之前，上游文件不管怎麼變都談不上「不同步」。 */
export function computeSyncFlags(status: TicketStatus): SyncFlags {
  const s = status.sync;
  return {
    analysis_stale: s.analysis_hash_at_impl_write !== null && s.analysis_hash_at_impl_write !== s.analysis_hash,
    implementation_stale:
      s.implementation_hash_at_verify_write !== null && s.implementation_hash_at_verify_write !== s.implementation_hash,
    verification_stale:
      s.verification_hash_at_test_write !== null && s.verification_hash_at_test_write !== s.verification_hash,
  };
}

/** true 代表對應那份檔案，跟 status.json 記錄的雜湊對不上——內容在這個 MCP 不知情的狀況下被改過（直接手動編輯、別的 AI 繞過 write_ticket_artifact）。跟 computeSyncFlags 是不同軸向：那組比的是「兩個都是舊記錄」彼此對不對得起來，這組比的是「舊記錄」跟「磁碟上現在真正的內容」對不對得起來，才抓得到繞過 MCP 的修改。 */
export interface ExternalChangeFlags {
  analysis_externally_modified: boolean;
  implementation_externally_modified: boolean;
  verification_externally_modified: boolean;
  test_externally_modified: boolean;
}

/**
 * 讀一次 01/02/03-*.md 現在磁碟上的實際內容、重新算雜湊，跟 status.json 裡 sync.*_hash 記錄的值比對。
 * 只有在「記錄過雜湊、也讀得到檔案」的情況下才可能判定為 true——檔案還沒被 write_ticket_artifact 寫過（sync.xxx_hash
 * 還是 null）或根本不存在（尚未走到那個階段）都不算「被外部改過」，只是還沒開始。
 * 呼叫端（get_ticket_status）發現任一個是 true，代表對應的 summaries.* 快取摘要跟 sync_flags 都可能已經過期，
 * 應該提醒使用者重新讀全文，不要只信快取——不需要也不應該自動做任何修正，那是 resync_ticket_artifact 的責任。
 */
export async function detectExternalChanges(ticketGid: string, status: TicketStatus): Promise<ExternalChangeFlags> {
  const [analysis, implementation, verification, test] = await Promise.all([
    readArtifact(ticketGid, "01-analysis.md"),
    readArtifact(ticketGid, "02-implementation.md"),
    readArtifact(ticketGid, "03-verification.md"),
    readArtifact(ticketGid, "04-test.md"),
  ]);
  const isModified = (content: string | null, recordedHash: string | null) =>
    recordedHash !== null && content !== null && hashTicketContent(content) !== recordedHash;
  return {
    analysis_externally_modified: isModified(analysis, status.sync.analysis_hash),
    implementation_externally_modified: isModified(implementation, status.sync.implementation_hash),
    verification_externally_modified: isModified(verification, status.sync.verification_hash),
    test_externally_modified: isModified(test, status.sync.test_hash),
  };
}

const ARTIFACT_HASH_KEY: Record<string, keyof TicketSyncState> = {
  "01-analysis.md": "analysis_hash",
  "02-implementation.md": "implementation_hash",
  "03-verification.md": "verification_hash",
  "04-test.md": "test_hash",
};

/** write_ticket_artifact 每次寫 01/02/03 之後呼叫，把「這份文件現在長怎樣」的雜湊記下來，供 computeSyncFlags 比對用。 */
export async function recordArtifactHash(ticketGid: string, filename: string, content: string): Promise<void> {
  const key = ARTIFACT_HASH_KEY[filename];
  if (!key) return;
  await updateStatus(ticketGid, (status) => ({ ...status, sync: { ...status.sync, [key]: hashTicketContent(content) } }));
}

/** 每次 appendSyncNote 寫完都會在檔案尾端留這一行不可見的 sentinel，當作「今天/這個階段是否已經同步過」的判斷依據——
 * 用固定格式的字串比對（trimmed.endsWith(cursor)），不解析 markdown 結構，不會被 syncNote 本文裡的 `#` 開頭行、
 * 巢狀子標題（### ...）或程式碼片段（shebang／#define／註解）誤判。HTML 註解在大多數 markdown 渲染器裡不會顯示，
 * 不會干擾人類閱讀時的體感。 */
function buildSyncCursor(dateStr: string, stageLabel: string): string {
  return `<!-- sync-cursor: ${dateStr} ${stageLabel} -->`;
}

/**
 * 把 syncNote 附加到上一階段的文件尾端，回傳附加後的完整內容（呼叫端要用這個重新算雜湊，不要用原本的 content 變數）。
 * 同一天、同一階段（例如同一輪反覆修正 02 好幾次）的多次呼叫，會合併進同一個標題底下、用 `---` 分隔線隔開，
 * 不會每次都開一個新標題——不然像某次實測情況（一天內對 02 寫入十幾次），01-analysis.md 尾端會疊出
 * 十幾個標題幾乎相同的區塊，等於把「忘記同步」換成「同步了但零碎、難讀」，沒有真正解決問題。
 * 用分隔線而不是條列符號 `- `：syncNote 常常是多段落甚至帶子項目的長文字，硬塞進單行條列符號會破壞 markdown 排版。
 * 「是不是同一個區塊」用檔尾的 sync-cursor sentinel 判斷（見 buildSyncCursor），不是掃描內容裡有沒有 `#` 開頭的行——
 * 後者會被 syncNote 本文的子標題/程式碼片段誤判，見 DESIGN-sync.md 的複查記錄。
 */
async function appendSyncNote(ticketGid: string, targetFilename: string, note: string, stageLabel: string): Promise<string> {
  const existing = (await readArtifact(ticketGid, targetFilename)) ?? "";
  const trimmed = existing.trimEnd();
  const today = nowIso().slice(0, 10);
  const heading = `## ${today} 同步更新（${stageLabel}自動追加）`;
  const cursor = buildSyncCursor(today, stageLabel);

  const isContinuation = trimmed.endsWith(cursor);

  const updated = isContinuation
    ? `${trimmed.slice(0, trimmed.length - cursor.length).trimEnd()}\n\n---\n\n${note}\n\n${cursor}\n`
    : `${trimmed}\n\n${heading}\n\n${note}\n\n${cursor}\n`;

  await writeArtifact(ticketGid, targetFilename, updated);
  return updated;
}

/**
 * 強制二選一同步機制：write_ticket_artifact 寫 02-implementation.md／03-verification.md 時，呼叫端這兩個檔名一定要帶 syncNote（見 index.ts 的必填檢查），這個函式處理實際的同步動作。
 * - syncNote === NO_SYNC_NEEDED：代表呼叫端已經明確判斷「這次沒有東西需要同步」，不會動上一階段文件的內容，只把它現在的雜湊記下來當作「已核對過」的快照。
 * - 其他任何文字：當成真正的同步內容，附加到上一階段文件尾端，並用附加後的新內容重新算雜湊。
 * 兩種情況都會讓 computeSyncFlags 對應的欄位變回 false——因為兩種情況都代表「這個時間點，下游已經跟上游核對過了」，差別只在核對的結果是「有更新」還是「確認無需更新」。
 */
const STAGE_SYNC_CONFIG: Record<
  "02-implementation.md" | "03-verification.md" | "04-test.md",
  { upstream: string; stageLabel: string; hashKey: keyof TicketSyncState; snapshotKey: keyof TicketSyncState }
> = {
  "02-implementation.md": {
    upstream: "01-analysis.md",
    stageLabel: "工程階段",
    hashKey: "analysis_hash",
    snapshotKey: "analysis_hash_at_impl_write",
  },
  "03-verification.md": {
    upstream: "02-implementation.md",
    stageLabel: "驗證階段",
    hashKey: "implementation_hash",
    snapshotKey: "implementation_hash_at_verify_write",
  },
  "04-test.md": {
    upstream: "03-verification.md",
    stageLabel: "測試階段",
    hashKey: "verification_hash",
    snapshotKey: "verification_hash_at_test_write",
  },
};

export async function recordStageSync(
  ticketGid: string,
  target: "02-implementation.md" | "03-verification.md" | "04-test.md",
  syncNote: string
): Promise<void> {
  const { upstream, stageLabel, hashKey, snapshotKey } = STAGE_SYNC_CONFIG[target];

  let upstreamHash: string;
  if (syncNote === NO_SYNC_NEEDED) {
    const current = (await readArtifact(ticketGid, upstream)) ?? "";
    upstreamHash = hashTicketContent(current);
  } else {
    const updated = await appendSyncNote(ticketGid, upstream, syncNote, stageLabel);
    upstreamHash = hashTicketContent(updated);
  }

  await updateStatus(ticketGid, (status) => ({
    ...status,
    sync: { ...status.sync, [hashKey]: upstreamHash, [snapshotKey]: upstreamHash },
  }));
}

/**
 * 記錄結案前唯一一關人類確認——使用者自己的實測＋程式碼品質審視結果。跟 advanceStage 的 verdict（AI 驗證師自己
 * 判定的 PASS/FAIL）是完全不同的欄位，呼叫端（index.ts 的 record_confirmation 工具）自行決定要不要限制只能在
 * stage === "verified" 時呼叫。
 * confirmed: false 時，除了記錄 note，也會把 verdict 重設回 null——讓這張票重新落入 list_pending_tickets 的
 * `pending`（標記 humanRejected: true），套用跟 AI 驗證師自己判 FAIL 完全一樣的根因分流機制去處理，而不是
 * 另外發明一條「人工打回」的獨立流程。注意這裡刻意不呼叫 advanceStage／不清空這個 confirmation 本身——
 * 那個函式會把 confirmation 一起清空，會連這則剛寫入的 note 都一起抹掉。
 */
export async function recordConfirmation(
  ticketGid: string,
  confirmed: boolean,
  note?: string | null
): Promise<TicketStatus> {
  return updateStatus(ticketGid, (status) => ({
    ...status,
    confirmation: { confirmed, confirmedAt: nowIso(), note: note ?? null },
    ...(confirmed === false ? { verdict: null } : {}),
  }));
}

/**
 * 使用者在 PENDING_HUMAN_ACTIONS.html 上對「Asana 內容已被異動」清單裡的某張票勾了「請 AI 優先處理」。
 * 純資料操作，只是把 human_requested_reanalysis 設成 true——不會、也不能觸發任何實際分析（bridge 沒有
 * LLM 能力）。真正的處理要等下一個呼叫 list_pending_tickets 的 AI 看到並主動對這張票呼叫
 * get_ticket_snapshot；那次呼叫（見 recordSnapshotContent）會自動清掉這個旗標，代表請求已兌現。
 */
export async function requestReanalysis(ticketGid: string): Promise<TicketStatus> {
  return updateStatus(ticketGid, (status) => ({ ...status, human_requested_reanalysis: true }));
}

/**
 * 記錄「先產規格、使用者確認、才動手寫程式碼」這道關卡的確認結果（只有 sdMode 為 "self-generated" 的專案會
 * 走到這裡）。跟 recordConfirmation（結案前那關）是完全獨立的兩個確認點，欄位分開存放。
 * confirmed: false 時只記錄 note，不動 stage——這張票的 stage 本來就還停在 "sd_drafted"（還沒推進到
 * "implemented"），呼叫端（規格撰寫者角色）看到 spec_confirmation.confirmed === false 就知道要依 note
 * 修改草稿，重新呼叫 advance_ticket_stage({ stage: "sd_drafted" }) 送出新版本，那次呼叫會自動清空這裡
 * （見 advanceStage），不需要另外套用 FAIL/rootCause 那套根因分流機制——規格草稿被打回不是「分析錯了」
 * 或「實作錯了」，就是規格本身還要修，不需要多一層根因判斷。
 */
export async function recordSpecConfirmation(
  ticketGid: string,
  confirmed: boolean,
  note?: string | null,
  sdNotRequired?: boolean,
  confirmedBy?: "human" | "agent"
): Promise<TicketStatus> {
  return updateStatus(ticketGid, (status) => ({
    ...status,
    spec_confirmation: {
      confirmed,
      confirmedAt: nowIso(),
      note: note ?? null,
      ...(sdNotRequired ? { sdNotRequired: true } : {}),
      // 只有非 asana-ticket 的票單才記錄 confirmedBy；Asana 票單的紀錄不得多出新 key。
      ...(confirmedBy && status.workflow_id && status.workflow_id !== "asana-ticket" ? { confirmedBy } : {}),
    },
  }));
}

/** spec_confirmation 為「本票不需 SD」時的可稽核說明（含使用者原話）；否則回 null。 */
export function describeSdSkip(record: ConfirmationRecord | null): string | null {
  if (!record?.sdNotRequired) return null;
  return `本票未產出 SD，依使用者指示略過：${record.note ?? ""}`;
}

/** 連續 FAIL 次數是否已經到達需要停下來問人的門檻——由 advanceStage 機械式維護 consecutive_fail_count，這裡只是算出布林值，邏輯比照 computeSyncFlags。 */
export function needsHumanReview(status: TicketStatus): boolean {
  return status.consecutive_fail_count >= 3;
}

/** 找不到票單追蹤目錄（尚未呼叫 get_ticket_snapshot）。 */
export class TicketDirNotFoundError extends Error {
  constructor(taskGid: string) {
    super(`找不到票單 ${taskGid} 的追蹤目錄，請先呼叫 get_ticket_snapshot 建立。`);
    this.name = "TicketDirNotFoundError";
  }
}

/** filename 不是合法的「票單目錄內相對路徑」（含 ..、絕對路徑、逃出票單目錄）。 */
export class ArtifactPathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ArtifactPathError";
  }
}

/**
 * 把 filename 解析成票單目錄 dir 底下的完整路徑；拒絕空字串、NUL、絕對路徑（含 Windows 磁碟機代號／UNC）、
 * 任何 `..` 區段，並在 path.resolve 之後再確認結果仍在 dir 內（雙重防線）。
 */
export function resolveArtifactPath(dir: string, filename: string): string {
  if (typeof filename !== "string" || filename.trim() === "") throw new ArtifactPathError("filename 不可為空。");
  if (filename.includes("\u0000")) throw new ArtifactPathError("filename 含不合法字元。");
  if (path.isAbsolute(filename) || path.win32.isAbsolute(filename) || path.posix.isAbsolute(filename) || /^[a-zA-Z]:/.test(filename)) {
    throw new ArtifactPathError("filename 不可為絕對路徑，只能是票單追蹤目錄內的相對檔名。");
  }
  if (filename.split(/[\\/]+/).some((seg) => seg === "..")) {
    throw new ArtifactPathError("filename 不可包含 .. 路徑區段。");
  }
  const root = path.resolve(dir);
  const full = path.resolve(root, filename);
  const rel = path.relative(root, full);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ArtifactPathError("filename 解析後超出票單追蹤目錄，已拒絕。");
  }
  return full;
}

export async function writeArtifact(ticketGid: string, filename: string, content: string): Promise<void> {
  const dir = await resolveTicketDir(ticketGid);
  const full = resolveArtifactPath(dir, filename);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, content, "utf-8");
}

export type ArtifactReadResult =
  | { status: "ok"; content: string }
  | { status: "not_found"; message: string }
  | { status: "no_ticket_dir"; message: string }
  | { status: "invalid_path"; message: string }
  | { status: "read_error"; message: string };

/** 結構化讀取：不丟例外，失敗原因以 status 區分（檔案不存在／票單尚未 snapshot／路徑不合法／其他讀取錯誤）。 */
export async function readArtifactResult(ticketGid: string, filename: string): Promise<ArtifactReadResult> {
  let dir: string;
  try {
    dir = await resolveTicketDir(ticketGid);
  } catch (err: any) {
    return { status: "no_ticket_dir", message: err?.message ?? `找不到票單 ${ticketGid} 的追蹤目錄，請先呼叫 get_ticket_snapshot。` };
  }
  let full: string;
  try {
    full = resolveArtifactPath(dir, filename);
  } catch (err: any) {
    return { status: "invalid_path", message: `路徑不合法：${err?.message ?? String(err)}` };
  }
  try {
    return { status: "ok", content: await readFile(full, "utf-8") };
  } catch (err: any) {
    if (err?.code === "ENOENT") return { status: "not_found", message: `票單 ${ticketGid} 的追蹤目錄下沒有 ${filename}，可能還沒走到會產生這份檔案的階段。` };
    return { status: "read_error", message: `讀取 ${filename} 失敗：${err?.message ?? String(err)}` };
  }
}

/** 舊介面：讀不到一律回 null（內部呼叫端沿用）；票單目錄不存在仍丟例外，行為與先前一致。 */
export async function readArtifact(ticketGid: string, filename: string): Promise<string | null> {
  const result = await readArtifactResult(ticketGid, filename);
  if (result.status === "ok") return result.content;
  if (result.status === "no_ticket_dir") throw new TicketDirNotFoundError(ticketGid);
  return null;
}

/**
 * 局部重建報告時，這張票在本機的顯示名稱——`status.name` 是 2026-08-24 才新增的欄位，這個
 * 日期之前就已經追蹤過的票單還沒被任何一次 get_ticket_snapshot 摸過，這個欄位是 null。與其讓
 * 使用者在報告裡看到一串看不懂的 taskGid，改讀這張票追蹤目錄裡本來就存在的 `ticket.md`（任何
 * 呼叫過 get_ticket_snapshot 的票單都一定有這份檔案，不管是新版還是舊版程式碼寫入的），取它第一行
 * `# 票名` 當顯示名稱——純讀本機檔案，不用額外呼叫 Asana。真的連 ticket.md 都讀不到（理論上不會
 * 發生，除非追蹤目錄被手動清過）才退回顯示 taskGid。
 */
export async function resolveTicketDisplayName(gid: string, status: TicketStatus): Promise<string> {
  if (status.name) return status.name;
  try {
    const ticketMd = await readArtifact(gid, "ticket.md");
    const firstLine = ticketMd?.split("\n")[0]?.trim();
    if (firstLine?.startsWith("# ") && firstLine.length > 2) return firstLine.slice(2).trim();
  } catch (err: any) {
    console.error(`[dev-pipeline-mcp] resolveTicketDisplayName(${gid}) failed: ${err?.message ?? err}`);
  }
  return gid;
}

/** 一筆手動待辦事項，帶著它是哪一份文件宣告的（resolve_manual_action 精準比對/移除時需要這個 filename，不能只有文字）。 */
export interface ManualActionItem {
  filename: "02-implementation.md" | "03-verification.md" | "04-test.md";
  text: string;
}

export interface PendingActionsReportInput {
  /** 只有 sdMode 為 "self-generated" 的專案才會有：規格撰寫者已產出草稿（stage: "sd_drafted"），等使用者確認/打回，工程師階段還不能開始。 */
  awaitingSpecConfirmation: { taskGid: string; name: string }[];
  awaitingConfirmation: { taskGid: string; name: string }[];
  needsHumanReview: { taskGid: string; name: string; consecutiveFailCount: number }[];
  /**
   * 已經判過 PASS（或先前分析過）的票單，Asana 上的內容後來又被改過——不能因為之前處理過就跳過，需要重新看內容決定要不要重新分析。
   * `humanRequested: true` 代表使用者在網頁上主動勾了「請 AI 優先處理」（見 human_requested_reanalysis），
   * 不是 AI 自己偵測到的——這種列成唯讀提示（已經送出請求，等下一個 AI 處理），沒有偵測到的列成可勾選（讓使用者主動要求）。
   */
  contentChanged: { taskGid: string; name: string; stage: string; humanRequested?: boolean }[];
  manualActions: { taskGid: string; name: string; actions: ManualActionItem[] }[];
  /**
   * 每個已登記 git 版控根目錄的未 commit 檔案，已依票單分組、且只保留「git status 真的還沒 commit、
   * 又有某張票的 manualActions 點名說是它改的」檔案——跟這次 pipeline 無關的其他未 commit 檔案整份省略，
   * 不在這份報告的職責範圍內（要查全部異動請自己跑 git status）。`registered: false` 代表這個 projectDir
   * 還沒呼叫過 project_config(kind='git_roots', action='register')。
   */
  uncommittedChanges: {
    registered: boolean;
    roots: {
      label: string;
      path: string;
      error?: string;
      ticketGroups: { taskGid: string; name: string; files: string[] }[];
    }[];
  };
}

/**
 * 把「這條 pipeline 跑完之後需要人工處理」的四類項目寫成一份持久化的 Markdown 檔案，取代原本只在聊天視窗
 * 提醒一次、換個 session 就找不到的做法。呼叫端（index.ts 的 list_pending_tickets）每次執行都會用當下
 * 重新算出來的資料整份覆寫這個檔案，不需要任何人記得手動維護，也不會因為聊天記錄被清掉/壓縮就遺失。
 * 檔案位置跟每張票自己的追蹤目錄同一層（<projectDir>/.asana-pipeline/<projectName>/），不是散落在各票單
 * 資料夾裡，方便使用者一次打開就看到這個 Asana 專案底下全部待處理項目。
 */
/**
 * 這張票給人看的「單號」——`assignTicketDir` 建追蹤目錄時，資料夾葉節點名稱本來就是
 * `sanitizeSegment(ticketNumber || taskGid)`（見上方 assignTicketDir），所以不需要另外存一份
 * ticketNumber 欄位，直接讀 tickets-index.json 記錄的目錄路徑、取最後一段當單號即可。偵測失敗
 * （或這張票還沒建過追蹤目錄）時，資料夾名稱本來就是退回 taskGid，這裡自然也是顯示 taskGid，
 * 跟現有行為一致，不會因為看不懂而顯示空白。
 */
async function resolveTicketNumberForDisplay(taskGid: string): Promise<string> {
  const dir = await getAssignedDir(taskGid);
  return dir ? path.basename(dir) : taskGid;
}

/** 批次把一批 taskGid 解析成單號，去重後平行查，供渲染報告時用（避免同一張票在多個區塊各自重複查一次）。 */
async function buildTicketNumberMap(taskGids: string[]): Promise<Map<string, string>> {
  const uniqueGids = Array.from(new Set(taskGids));
  const entries = await Promise.all(
    uniqueGids.map(async (gid) => [gid, await resolveTicketNumberForDisplay(gid)] as const)
  );
  return new Map(entries);
}

/**
 * 依票號做自然排序（不是字串排序）：取字串裡「最後一段數字」比較，讓 PROJ-9 排在 PROJ-33 前面，
 * 而不是被純字串排序誤判成 PROJ-33 < PROJ-9。取不到數字（例如退回顯示的 taskGid，或格式特殊的
 * 票號）就退回單純字串比較，維持穩定排序，不會噴錯。
 */
function compareTicketNumbers(a: string, b: string): number {
  const numA = a.match(/(\d+)(?!.*\d)/)?.[1];
  const numB = b.match(/(\d+)(?!.*\d)/)?.[1];
  if (numA !== undefined && numB !== undefined) {
    const diff = parseInt(numA, 10) - parseInt(numB, 10);
    if (diff !== 0) return diff;
  }
  return a.localeCompare(b);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * 把「跟票單有關的未 commit 檔案」排成「Git 尚未 commit 的變更」這個區塊，依票單分組——沒登記過 git
 * 根目錄、git status 執行失敗、或有根目錄但沒有任何票單點名的檔案還沒 commit，都各自給一句清楚的說明，
 * 不要讓使用者猜「是沒登記、真的沒異動、還是只是沒票單認領」。**每一條以票號（單號）當作最前面的主要
 * 識別字，票名放在後面**（而不是票名在前、票號縮在括號裡當附註）——使用者要在一堆行裡快速找到「這是
 * 哪張票」，票號才是他們真正用來比對 Asana 的鍵；同時把每個 git root 底下的票單群組依票號自然排序，
 * 不依票單被發現/處理的先後順序或票名字母順序排列。這個區塊沒有勾選框——沒有對應的 MCP 工具能「標記
 * 已 commit」，那本來就是使用者自己跑 git commit 的事，這裡純粹唯讀提醒。
 */
function renderUncommittedSectionHtml(
  uncommitted: PendingActionsReportInput["uncommittedChanges"],
  numberMap: Map<string, string>
): string {
  if (!uncommitted.registered) {
    return `<p class="empty">這個專案還沒登記 git 版控根目錄，呼叫 <code>project_config(kind='git_roots', action='register')</code> 之後才能檢查。</p>`;
  }
  const items = uncommitted.roots.flatMap((r) => {
    if (r.error) {
      return [`<li class="readonly-row neutral"><span class="row-title">${escapeHtml(r.label)}（${escapeHtml(r.path)}）</span><p class="row-detail">git status 執行失敗：${escapeHtml(r.error)}</p></li>`];
    }
    if (r.ticketGroups.length === 0) {
      return [`<li class="readonly-row neutral"><span class="row-title">${escapeHtml(r.label)}（${escapeHtml(r.path)}）</span><p class="row-detail">沒有票單點名的檔案還沒 commit。</p></li>`];
    }
    const sortedGroups = [...r.ticketGroups].sort((a, b) =>
      compareTicketNumbers(numberMap.get(a.taskGid) ?? a.taskGid, numberMap.get(b.taskGid) ?? b.taskGid)
    );
    return sortedGroups.map((g) => {
      const number = numberMap.get(g.taskGid) ?? g.taskGid;
      const fileList = g.files.map((f) => `<li>${escapeHtml(f)}</li>`).join("");
      return `<li class="readonly-row neutral"><span class="row-title">${escapeHtml(r.label)} — <code>${escapeHtml(number)}</code>：${escapeHtml(g.name)}</span><p class="row-detail">${g.files.length} 個檔案有異動未 commit：</p><ul class="file-list">${fileList}</ul></li>`;
    });
  });
  return items.length > 0 ? `<ul class="readonly-list">${items.join("")}</ul>` : `<p class="empty">（無）</p>`;
}

/** 工程師/驗證師/測試工程師在 02/03/04 文件裡標給使用者「手動貼上去用」的內容區塊（SQL、設定值…）。 */
export interface ManualBlock {
  title: string;
  lang: string;
  body: string;
}

const DEFAULT_MANUAL_BLOCK_TITLE = "手動貼上內容";
const FENCED_BLOCK_RE = /^[ \t]*```([^\n`]*)\n([\s\S]*?)\n[ \t]*```[ \t]*$/gm;
const MANUAL_INFO_RE = /^(?:(\S+)\s+)?manual(?::\s*(.+))?$/;

/**
 * 從票單追蹤文件（02/03/04）抽出約定標記過的程式碼區塊：info string 帶 `manual`，可選 `:標題`，
 * 例如 ```sql manual:新增3語系選項。沒帶 manual 的一般程式碼區塊一律忽略。
 * 內容只在產生報告時從文件現讀，不存進 status.json，所以不會繞過 detectSensitiveManualActions 的防護。
 */
export function extractManualBlocks(content: string): ManualBlock[] {
  const blocks: ManualBlock[] = [];
  for (const match of content.replace(/\r\n/g, "\n").matchAll(FENCED_BLOCK_RE)) {
    const info = MANUAL_INFO_RE.exec(match[1].trim());
    if (!info) continue;
    blocks.push({ lang: info[1] ?? "", title: info[2]?.trim() || DEFAULT_MANUAL_BLOCK_TITLE, body: match[2] });
  }
  return blocks;
}

/** 讀這張票「還有待辦」的那幾份文件，收集裡面的手動貼上區塊；單份讀不到（沒建立過／檔案被清）就略過，不影響報告其他部分。 */
async function loadManualBlocks(manualActions: PendingActionsReportInput["manualActions"]): Promise<Map<string, ManualBlock[]>> {
  const result = new Map<string, ManualBlock[]>();
  for (const ticket of manualActions) {
    const filenames = [...new Set(ticket.actions.map((a) => a.filename))];
    const blocks: ManualBlock[] = [];
    for (const filename of filenames) {
      try {
        const content = await readArtifact(ticket.taskGid, filename);
        if (content) blocks.push(...extractManualBlocks(content));
      } catch (err: any) {
        console.error(`[dev-pipeline-mcp] loadManualBlocks(${ticket.taskGid}, ${filename}) failed: ${err?.message ?? err}`);
      }
    }
    if (blocks.length > 0) result.set(ticket.taskGid, blocks);
  }
  return result;
}

function renderManualBlocksRow(blocks: ManualBlock[]): string {
  const details = blocks.map(
    (b) => `<details class="manual-block">
        <summary>${escapeHtml(b.title)}${b.lang ? ` <code>${escapeHtml(b.lang)}</code>` : ""}</summary>
        <div class="block-tools"><button type="button" class="btn btn-copy" data-copy>複製</button></div>
        <pre><code>${escapeHtml(b.body)}</code></pre>
      </details>`
  );
  return `<li class="readonly-row neutral manual-blocks">
      <span class="row-title">📋 手動貼上內容（${blocks.length}）</span>
      ${details.join("\n      ")}
    </li>`;
}

function renderManualActionsSection(
  manualActions: PendingActionsReportInput["manualActions"],
  numberMap: Map<string, string>,
  blocksByTicket: Map<string, ManualBlock[]>
): string {
  const rows = manualActions.flatMap((t) => {
    const number = numberMap.get(t.taskGid) ?? t.taskGid;
    const actionRows = t.actions.map(
      (a) => `<li class="action-row accent">
        <label>
          <input type="checkbox" data-manual-checkbox data-taskgid="${escapeHtml(t.taskGid)}" data-filename="${escapeHtml(a.filename)}" data-action="${escapeHtml(a.text)}">
          <span class="row-title">${escapeHtml(t.name)}（<code>${escapeHtml(number)}</code>）</span>
        </label>
        <p class="row-detail">${escapeHtml(a.text)}</p>
        <p class="row-error" hidden></p>
      </li>`
    );
    const blocks = blocksByTicket.get(t.taskGid);
    return blocks ? [...actionRows, renderManualBlocksRow(blocks)] : actionRows;
  });
  return rows.length > 0 ? `<ul class="action-list">${rows.join("")}</ul>` : `<p class="empty">（無）</p>`;
}

const SVN_STATUS_LABEL: Record<string, { text: string; tone: string }> = {
  conflicted: { text: "衝突", tone: "stale" },
  modified: { text: "已修改", tone: "warn" },
  added: { text: "已加入，待上傳", tone: "good" },
  deleted: { text: "已標記刪除，待上傳", tone: "stale" },
  unversioned: { text: "新檔案（尚未加入版控）", tone: "accent" },
  missing: { text: "本機找不到這個檔案", tone: "stale" },
  replaced: { text: "已取代", tone: "warn" },
  incomplete: { text: "上次更新沒做完，可按「從 SVN 更新」補完", tone: "warn" },
};
const SVN_STATUS_ORDER = ["conflicted", "modified", "added", "deleted", "unversioned", "missing", "replaced", "incomplete"];
/** 勾得起來、可以一起 commit 的狀態。 */
const SVN_SELECTABLE = new Set(["modified", "added", "deleted", "unversioned", "replaced"]);
const SVN_DIFFABLE = new Set(["modified", "added", "unversioned", "replaced"]);
const SVN_MAX_ROWS = 300;

function svnRowButtons(entry: WcEntry): string {
  const buttons: string[] = [];
  if (SVN_DIFFABLE.has(entry.status)) buttons.push(`<button type="button" class="btn" data-svn-op="diff">看差異</button>`);
  // 衝突項目（含樹狀衝突）刪除/還原都會被拒絕，不顯示會失敗的按鈕，改由說明文字引導去 TortoiseSVN 處理。
  if (entry.status === "conflicted" || entry.treeConflict) return buttons.join("");
  if (entry.status === "missing") buttons.push(`<button type="button" class="btn btn-no" data-svn-op="delete">標記為從 SVN 刪除</button>`);
  if (entry.status === "added") buttons.push(`<button type="button" class="btn" data-svn-op="revert">取消加入</button>`);
  if (entry.status === "deleted") buttons.push(`<button type="button" class="btn" data-svn-op="revert">取消刪除</button>`);
  if (entry.status === "missing") buttons.push(`<button type="button" class="btn" data-svn-op="revert">還原檔案</button>`);
  return buttons.join("");
}

function renderSvnRow(entry: WcEntry): string {
  const label = SVN_STATUS_LABEL[entry.treeConflict ? "conflicted" : entry.status] ?? { text: entry.status, tone: "neutral" };
  const selectable = SVN_SELECTABLE.has(entry.status) && !entry.treeConflict;
  const checkbox = selectable
    ? `<input type="checkbox" data-svn-select>`
    : `<input type="checkbox" disabled title="這個狀態不能直接上傳">`;
  const conflictNote =
    entry.status === "conflicted" || entry.treeConflict
      ? `<p class="row-detail">發生衝突（常見情況：你在本機新增或修改的項目，遠端已經被刪除或搬移）。請到 TortoiseSVN 對它按右鍵 →「檢查修改」或「已解決」處理；這裡不會自動處理，所以不能上傳、取消或刪除。</p>`
      : "";
  const propNote = entry.propsModified && entry.status !== "conflicted" ? `<span class="svn-note">（屬性也有異動）</span>` : "";
  return `<li class="action-row svn-row tone-${label.tone}" data-svn-path="${escapeHtml(entry.path)}" data-svn-status="${escapeHtml(entry.status)}">
        <label>
          ${checkbox}
          <span class="svn-badge tone-${label.tone}">${escapeHtml(label.text)}</span>
          <code class="svn-file">${escapeHtml(entry.path)}</code>${propNote}
        </label>
        <div class="svn-row-actions">${svnRowButtons(entry)}</div>
        ${conflictNote}
        <pre class="svn-diff" hidden></pre>
        <p class="row-error" hidden></p>
      </li>`;
}

function renderSvnWorkCopy(wc: SvnWorkCopySummary): string {
  const head = `<div class="svn-wc-head">
        <span class="row-title">${escapeHtml(wc.label)}</span>
        <span class="svn-wc-actions">
          <button type="button" class="btn" data-svn-op="refresh">重新整理狀態</button>
          <button type="button" class="btn" data-svn-op="update">從 SVN 更新</button>
          <button type="button" class="btn" data-svn-op="cleanup" hidden>清除 SVN 鎖定</button>
        </span>
      </div>
      <p class="meta"><code>${escapeHtml(wc.workCopyPath)}</code>${wc.remoteUrl ? `　→　<code>${escapeHtml(wc.remoteUrl)}</code>` : ""}</p>`;
  if (wc.error) {
    return `<div class="svn-wc" data-svn-label="${escapeHtml(wc.label)}">${head}
      <p class="row-error">${escapeHtml(wc.error)}</p>
      <p class="svn-result" hidden></p>
    </div>`;
  }
  const sorted = [...wc.entries].sort((a, b) => {
    const rank = (e: WcEntry) => {
      const idx = SVN_STATUS_ORDER.indexOf(e.treeConflict ? "conflicted" : e.status);
      return idx === -1 ? SVN_STATUS_ORDER.length : idx;
    };
    return rank(a) - rank(b) || a.path.localeCompare(b.path);
  });
  const shown = sorted.slice(0, SVN_MAX_ROWS);
  const list =
    shown.length === 0
      ? `<p class="empty">（沒有尚未上傳的變更）</p>`
      : `<ul class="action-list svn-list">${shown.map(renderSvnRow).join("")}</ul>${
          sorted.length > shown.length ? `<p class="meta">只顯示前 ${SVN_MAX_ROWS} 筆，還有 ${sorted.length - shown.length} 筆，請先處理後重新整理。</p>` : ""
        }`;
  const commitBox =
    shown.length === 0
      ? ""
      : `<div class="svn-commit">
        <textarea data-svn-message rows="2" placeholder="commit 訊息（必填），例如：[UGLT-54] 更新 SM31 規格書"></textarea>
        <button type="button" class="btn btn-yes" data-svn-op="commit">上傳選取的項目到 SVN</button>
        <span class="svn-selected-count"></span>
      </div>`;
  return `<div class="svn-wc" data-svn-label="${escapeHtml(wc.label)}">${head}
      ${list}
      ${commitBox}
      <p class="svn-result" hidden></p>
    </div>`;
}

/** SVN 區塊最上方的捷徑：連到 svn-mcp 的 svn-edit 介面（瀏覽、批次上傳、編輯）；沒有連結時不顯示。 */
function renderSvnEditShortcut(link: SvnEditLink | null): string {
  if (!link) return "";
  return `<p class="svn-edit-shortcut"><a class="btn btn-yes" href="${escapeHtml(link.url)}" target="_blank" rel="noopener">🧰 開啟 svn-mcp 介面（svn-edit）</a> <span class="meta">瀏覽 SVN 目錄、批次上傳檔案或資料夾、編輯規格書；連線 <code>${escapeHtml(link.connection)}</code>${link.startDir ? `，起始目錄 <code>${escapeHtml(link.startDir)}</code>` : ""}。</span></p>`;
}

/** 有 svn-edit 連結的專案，SVN 的瀏覽、上傳、編輯都在 svn-edit 做，報告不再列本機工作副本；沒有連結才退回舊的工作副本清單。 */
function renderSvnSection(data: SvnReportData, link: SvnEditLink | null): string {
  if (link) return renderSvnEditShortcut(link);
  return renderSvnWorkCopies(data);
}

const SVN_INTRO_WORKCOPY = `這是本機 SVN 工作副本跟遠端的差距：勾選要上傳的項目、填好 commit 訊息，按「上傳」就會（必要時先加入版控）一次 commit 到 SVN。<strong>這些按鈕只有你在網頁上按得到，AI 沒有任何工具能修改 SVN。</strong>遇到衝突不會自動處理，請到 TortoiseSVN 解決。`;
const SVN_INTRO_SVN_EDIT = `SVN 的瀏覽、上傳與編輯都在 svn-mcp 的 svn-edit 介面進行。<strong>寫入只有你在 svn-edit 按得到，AI 沒有任何工具能修改 SVN。</strong>`;

function renderSvnWorkCopies(data: SvnReportData): string {
  if (!data.registered) {
    return `<p class="empty">這個專案還沒登記 SVN 工作副本。呼叫 <code>project_config(kind='svn_workcopies', action='register')</code> 登記後，這裡會列出還沒上傳到 SVN 的變更，並提供上傳／更新／刪除按鈕。</p>`;
  }
  return data.workCopies.map(renderSvnWorkCopy).join("\n");
}

/** awaitingConfirmation（record_confirmation）跟 awaitingSpecConfirmation（record_spec_confirmation）共用同一種「確認/打回＋打回要填原因」卡片形狀，只有文案跟打的 endpoint 不同。 */
function renderConfirmSection(
  items: { taskGid: string; name: string }[],
  numberMap: Map<string, string>,
  opts: { endpoint: string; tone: "warn" | "accent"; yesLabel: string; noLabel: string; notePlaceholder: string }
): string {
  const rows = items.map((t) => {
    const number = numberMap.get(t.taskGid) ?? t.taskGid;
    return `<li class="confirm-row ${opts.tone}">
      <span class="row-title">${escapeHtml(t.name)}（<code>${escapeHtml(number)}</code>）</span>
      <div class="confirm-actions">
        <button type="button" class="btn btn-yes" data-confirm-yes data-endpoint="${opts.endpoint}" data-taskgid="${escapeHtml(t.taskGid)}">${escapeHtml(opts.yesLabel)}</button>
        <button type="button" class="btn btn-no" data-confirm-no>${escapeHtml(opts.noLabel)}</button>
      </div>
      <div class="reject-note-panel" hidden>
        <textarea placeholder="${escapeHtml(opts.notePlaceholder)}" rows="2"></textarea>
        <button type="button" class="btn btn-reject-submit" data-confirm-reject-submit data-endpoint="${opts.endpoint}" data-taskgid="${escapeHtml(t.taskGid)}">送出</button>
      </div>
      <p class="row-error" hidden></p>
    </li>`;
  });
  return rows.length > 0 ? `<ul class="action-list">${rows.join("")}</ul>` : `<p class="empty">（無）</p>`;
}

function renderReadonlySection(items: string[], tone: "stale" | "neutral"): string {
  if (items.length === 0) return `<p class="empty">（無）</p>`;
  return `<ul class="readonly-list">${items.map((html) => `<li class="readonly-row ${tone}">${html}</li>`).join("")}</ul>`;
}

/**
 * 「Asana 內容已被異動」清單：還沒被使用者要求優先處理的票，列成可勾選（勾了就呼叫
 * `/request-reanalysis`，寫入 human_requested_reanalysis，等下一個連上這個專案的 AI 主動處理——
 * bridge 沒有 LLM 能力，勾選本身不會立刻觸發任何分析）；已經勾過的票，改列成唯讀提示，避免重複勾選。
 */
function renderChangedSection(
  items: PendingActionsReportInput["contentChanged"],
  numberMap: Map<string, string>
): string {
  if (items.length === 0) return `<p class="empty">（無）</p>`;
  const rows = items.map((t) => {
    const number = numberMap.get(t.taskGid) ?? t.taskGid;
    const title = `<span class="row-title">${escapeHtml(t.name)}（<code>${escapeHtml(number)}</code>，目前階段：${escapeHtml(t.stage)}）</span>`;
    if (t.humanRequested) {
      return `<li class="readonly-row stale">
        ${title}
        <p class="row-detail">✓ 已標記「請 AI 優先處理」，等下一個連上這個專案的 AI 主動重新確認。</p>
      </li>`;
    }
    return `<li class="action-row stale">
      <label>
        <input type="checkbox" data-request-reanalysis data-taskgid="${escapeHtml(t.taskGid)}">
        ${title}
      </label>
      <p class="row-detail">勾選＝請 AI 優先處理，不會立刻執行——會等下一個連上這個專案的 AI 主動重新確認。</p>
      <p class="row-error" hidden></p>
    </li>`;
  });
  return `<ul class="action-list">${rows.join("")}</ul>`;
}

/**
 * `templates/pending-actions.html` 是這份報告樣式/骨架唯一的來源（見該檔案開頭說明）。
 * 這裡只做一輪 `{{TOKEN}}` 全域替換，不重掃替換後的內容，所以某個票單標題/備註裡就算剛好包含
 * 字面上的 `{{...}}` 也不會被誤當成佔位符繼續替換。
 *
 * 路徑用 import.meta.url 反推，而不是寫死相對於 process.cwd() 的路徑——這樣不管呼叫端從哪個
 * 工作目錄啟動這個 MCP 都能正確定位到 `dev-pipeline-mcp/templates/`（跟 dist/pipeline-store.js
 * 或 src/pipeline-store.ts 同一層的上一層）。
 */
let cachedTemplate: string | null = null;
async function loadPendingActionsTemplate(): Promise<string> {
  if (cachedTemplate) return cachedTemplate;
  const here = path.dirname(fileURLToPath(import.meta.url));
  const templatePath = path.join(here, "..", "templates", "pending-actions.html");
  cachedTemplate = await readFile(templatePath, "utf-8");
  return cachedTemplate;
}

function renderTemplate(template: string, tokens: Record<string, string | number>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key) => (key in tokens ? String(tokens[key]) : match));
}

/**
 * 這個專案「規格書在 SVN 上」時，給報告頁用的 svn-edit 連結；不適用（沒登記設定、self-generated、沒有 SVN 連線）或查不到
 * 都回傳 null——這只是方便性的連結，絕不能因為它查不到就讓整份報告寫不出來。
 * 專案 ID 從這個專案底下任一張票的 project_gid 反查（舊票單要等下次 get_ticket_snapshot 才有），所以呼叫端不需要多傳參數。
 */
async function resolveProjectSvnEditLink(projectDir: string, projectName: string): Promise<SvnEditLink | null> {
  try {
    for (const gid of await listTicketsUnderProject(projectDir, projectName)) {
      const ticket = await peekStatus(gid);
      if (ticket.project_gid) return buildSvnEditLink(await resolveSasdConfig(ticket.project_gid, ticket.name));
    }
  } catch (err: any) {
    console.error(`[dev-pipeline-mcp] resolveProjectSvnEditLink failed: ${err?.message ?? err}`);
  }
  return null;
}

export async function writePendingActionsReport(
  projectDir: string,
  projectName: string,
  input: PendingActionsReportInput
): Promise<string> {
  const dir = path.join(projectDir, ".asana-pipeline", sanitizeSegment(projectName));
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, "PENDING_HUMAN_ACTIONS.html");

  // 這份報告曾經是純文字 Markdown（`PENDING_HUMAN_ACTIONS.md`），改成互動版 HTML 後舊檔案
  // 會變成一份不會再更新的過期快照，容易被誤讀——直接刪掉，不留兩份格式共存造成混淆。
  await rm(path.join(dir, "PENDING_HUMAN_ACTIONS.md"), { force: true });

  const allGids = [
    ...input.awaitingSpecConfirmation.map((t) => t.taskGid),
    ...input.awaitingConfirmation.map((t) => t.taskGid),
    ...input.needsHumanReview.map((t) => t.taskGid),
    ...input.contentChanged.map((t) => t.taskGid),
    ...input.manualActions.map((t) => t.taskGid),
    ...input.uncommittedChanges.roots.flatMap((r) => r.ticketGroups.map((g) => g.taskGid)),
  ];
  const numberMap = await buildTicketNumberMap(allGids);
  const number = (taskGid: string) => numberMap.get(taskGid) ?? taskGid;

  const manualActionsCount = input.manualActions.reduce((sum, t) => sum + t.actions.length, 0);
  const manualBlocks = await loadManualBlocks(input.manualActions);
  const svnEditLink = await resolveProjectSvnEditLink(projectDir, projectName);
  const svnData: SvnReportData = svnEditLink ? { registered: false, workCopies: [] } : await getSvnReportData(projectDir);
  const bridgeToken = await getBridgeToken();
  const bridgePort = resolveHttpBridgePort();

  const template = await loadPendingActionsTemplate();
  const html = renderTemplate(template, {
    TITLE: `待人工處理清單 — ${escapeHtml(projectName)}`,
    PROJECT_NAME: escapeHtml(projectName),
    LAST_UPDATED: escapeHtml(nowIso()),
    BRIDGE_PORT: bridgePort,
    SPEC_DRAFT_COUNT: input.awaitingSpecConfirmation.length,
    SPEC_DRAFT_SECTION: renderConfirmSection(input.awaitingSpecConfirmation, numberMap, {
      endpoint: "/record-spec-confirmation",
      tone: "accent",
      yesLabel: "✅ 規格沒問題，可以開始寫程式碼",
      noLabel: "❌ 打回，需要修改",
      notePlaceholder: "規格草稿哪裡需要修改？",
    }),
    AWAITING_COUNT: input.awaitingConfirmation.length,
    AWAITING_SECTION: renderConfirmSection(input.awaitingConfirmation, numberMap, {
      endpoint: "/record-confirmation",
      tone: "warn",
      yesLabel: "✅ 沒問題，結案",
      noLabel: "❌ 有問題，回報",
      notePlaceholder: "實測時發現了什麼問題？",
    }),
    STUCK_COUNT: input.needsHumanReview.length,
    STUCK_SECTION: renderReadonlySection(
      input.needsHumanReview.map((t) => `<span class="row-title">${escapeHtml(t.name)}（<code>${escapeHtml(number(t.taskGid))}</code>，已連續 FAIL ${t.consecutiveFailCount} 次）</span>`),
      "stale"
    ),
    CHANGED_COUNT: input.contentChanged.length,
    CHANGED_SECTION: renderChangedSection(input.contentChanged, numberMap),
    MANUAL_COUNT: manualActionsCount,
    MANUAL_SECTION: renderManualActionsSection(input.manualActions, numberMap, manualBlocks),
    GIT_SECTION: renderUncommittedSectionHtml(input.uncommittedChanges, numberMap),
    SVN_COUNT_BADGE: svnEditLink ? "" : `<span class="count-badge">${svnData.workCopies.reduce((sum, wc) => sum + wc.entries.length, 0)}</span>`,
    SVN_TITLE: svnEditLink ? "SVN（svn-edit）" : "SVN 尚未上傳的變更",
    SVN_INTRO: svnEditLink ? SVN_INTRO_SVN_EDIT : SVN_INTRO_WORKCOPY,
    SVN_SECTION: renderSvnSection(svnData, svnEditLink),
    SVN_EDIT_SECTION: renderSvnEditSection(svnEditLink),
    BRIDGE_TOKEN: escapeHtml(bridgeToken),
    PROJECT_DIR: escapeHtml(projectDir),
    PROJECT_FOLDER: escapeHtml(sanitizeSegment(projectName)),
  });

  await writeFile(filePath, html, "utf-8");
  return filePath;
}
