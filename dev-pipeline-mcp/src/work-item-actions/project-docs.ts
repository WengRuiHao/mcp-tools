import { updateStatus } from "../pipeline-store.js";
import { requestDecisions } from "../cross-module-requests.js";
import { capabilityProblems } from "../capability.js";
import { CAPACITY_FILE, capacityDocProblems, parseCapacityAssumptions } from "../capacity-assumptions.js";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkBpmn } from "../bpmn-check.js";
import { layoutBpmn } from "../bpmn-layout.js";
import { buildBpmnViewerHtml } from "../bpmn-view.js";
import { CROSS_REQUESTS_FILE, crossRequestProblems, parseCrossRequests } from "../cross-module-requests.js";
import { LEGACY_EXCEPTIONS_FILE, legacyExceptionAdditionProblem, legacyExceptionProblems } from "../legacy-exceptions.js";
import { PERMISSION_FILE, parsePermissionCodes, permissionDocProblems } from "../workflow/permission-check.js";
import { MODULE_MAP_FILE, contractExampleProblems, glossaryProblems, interfaceChangeNotices, interfaceConditionProblems, parseContractExamples, moduleMapProblems, parseGlossary, parseModuleMap, parseScenarios, scenarioProblems } from "../module-map.js";
import { getSection, parseSections, replaceSection, sectionSha256, singleSectionKey } from "../doc-sections.js";
import { SYSTEM_DESIGN_FILE, systemDesignGrowthBlock, systemDesignSizeWarnings } from "../system-design-size.js";
import { refreshIndexDoc } from "./index-doc.js";
import { PROJECT_DOCS_DIR, PROJECT_DOC_NAMES, ProjectDocConflictError, isProjectDocName, listProjectDocs, readProjectDoc, writeProjectDoc } from "../project-docs-store.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { loadWorkItem } from "./context.js";
import type { WorkItemArgs } from "./schema.js";

/** 專案層級文件（跨功能共用）的讀寫動作；檔名限固定白名單，寫入記錄在工作項目狀態，供交付摘要呈現。 */

const MAX_RECORDED_CHANGES = 50;

async function projectDirOf(workItemId: string): Promise<{ id: string; dir: string; projectDir: string; status: Awaited<ReturnType<typeof loadWorkItem>>["status"] }> {
  const ctx = await loadWorkItem(workItemId);
  const projectDir = ctx.status.project_dir;
  if (!projectDir) throw new WorkItemActionError(`工作項目「${ctx.id}」沒有記錄專案目錄，無法存取專案層文件`);
  return { id: ctx.id, dir: ctx.dir, projectDir, status: ctx.status };
}

function assertName(filename: string): void {
  if (!isProjectDocName(filename)) throw new WorkItemActionError(`不允許的專案層文件名稱「${filename}」；只接受：${PROJECT_DOC_NAMES.join("、")}`);
}

const requireMarkdown = (filename: string): void => {
  if (!filename.endsWith(".md")) throw new WorkItemActionError(`section 只能用在 .md 專案層文件，「${filename}」不是`);
};
const listKeys = (text: string): string => parseSections(text).map((x) => x.key).join("、") || "（沒有任何段落）";
const MAX_SECTION_RETRIES = 3;
const BPMN_FILE = "system-bpmn.bpmn";
const BPMN_VIEW_FILE = "system-bpmn.html";

/** 寫入系統 BPMN 後順便產出獨立的 HTML 檢視檔（同資料夾）；.bpmn 本身不動。BPMN 無法解析就不產出（解析問題已在 bpmnWarnings）；產出失敗只回警告。 */
async function writeBpmnView(projectDir: string, bpmnXml: string): Promise<{ bpmnViewFile?: string; bpmnViewWarning?: string }> {
  let laidOut: string;
  try {
    laidOut = await layoutBpmn(bpmnXml);
  } catch {
    return {};
  }
  try {
    const view = await buildBpmnViewerHtml(laidOut, "系統 BPMN");
    if (!view.available) return { bpmnViewWarning: view.reason };
    await mkdir(path.join(projectDir, PROJECT_DOCS_DIR), { recursive: true });
    await writeFile(path.join(projectDir, PROJECT_DOCS_DIR, BPMN_VIEW_FILE), view.html, "utf-8");
    return { bpmnViewFile: `${PROJECT_DOCS_DIR}/${BPMN_VIEW_FILE}` };
  } catch (e) {
    return { bpmnViewWarning: `HTML 檢視檔產生失敗：${errorMessage(e)}` };
  }
}

/** 跨模組請求文件的結構檢查；專案有模組地圖才核對對象模組。 */
async function crossRequestDocProblems(projectDir: string, content: string): Promise<string[]> {
  const map = await readProjectDoc(projectDir, MODULE_MAP_FILE).catch(() => null);
  const names = map && map.exists ? parseModuleMap(map.content).map((m) => m.name) : undefined;
  return crossRequestProblems(parseCrossRequests(content), names);
}

/** 段落式寫入：只比對該段版本，合併進最新的整份文件再寫入；整份在讀寫之間被別人改過就重新合併（最多 MAX_SECTION_RETRIES 次）。 */
/** system-design.md 已超標時不准再變大（見 systemDesignGrowthBlock）。 */
function guardSystemDesignGrowth(filename: string, before: string, after: string): void {
  if (filename !== SYSTEM_DESIGN_FILE) return;
  const block = systemDesignGrowthBlock(before, after);
  if (block) throw new WorkItemActionError(block);
}

async function writeSection(projectDir: string, filename: string, section: string, newSection: string, expected: string | undefined): Promise<{ content: string; before: string; result: Awaited<ReturnType<typeof writeProjectDoc>> }> {
  requireMarkdown(filename);
  try {
    singleSectionKey(newSection, section);
  } catch (e) {
    throw new WorkItemActionError(errorMessage(e));
  }
  for (let attempt = 0; attempt < MAX_SECTION_RETRIES; attempt++) {
    const doc = await readProjectDoc(projectDir, filename);
    const current = getSection(doc.content, section);
    if (current === undefined && expected !== undefined) throw new WorkItemActionError(`文件「${filename}」現在沒有「## ${section}」這一段（可能被別人刪了）；請重新讀取後再決定`, { conflict: true });
    if (current !== undefined) {
      if (expected === undefined) throw new WorkItemActionError(`「## ${section}」已存在，改寫必須帶 expectedSectionSha256（先用 project_doc_read 帶 section 讀取，取得 sectionSha256）`);
      if (expected !== sectionSha256(current)) throw new WorkItemActionError(`「## ${section}」在你讀取之後已被更新；請重新讀取該段，只重做自己的改動再寫入`, { conflict: true });
    }
    const content = replaceSection(doc.content, section, newSection);
    guardSystemDesignGrowth(filename, doc.content, content);
    try {
      return { content, before: doc.content, result: await writeProjectDoc(projectDir, filename, content, doc.sha256 !== null ? { expectedSha256: doc.sha256 } : {}) };
    } catch (e) {
      if (e instanceof ProjectDocConflictError) continue; // 別的段落剛被改：重新讀取合併
      throw new WorkItemActionError(errorMessage(e));
    }
  }
  throw new WorkItemActionError(`「${filename}」正被頻繁寫入，合併重試 ${MAX_SECTION_RETRIES} 次仍失敗；請稍後重試`, { conflict: true });
}

/** project_doc_read：不帶 filename 列出現有文件與可用名稱；帶 filename 回內容與 sha256（寫入時帶回 expectedSha256 做版本比對）。 */
export async function handleProjectDocRead(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId } = need("project_doc_read", a, ["workItemId"]);
  const { id, projectDir } = await projectDirOf(workItemId);
  if (a.filename === undefined || a.filename.trim() === "") {
    return okReply({ workItemId: id, docs: await listProjectDocs(projectDir), allowedNames: [...PROJECT_DOC_NAMES] });
  }
  assertName(a.filename);
  const doc = await readProjectDoc(projectDir, a.filename);
  if (a.section !== undefined) {
    requireMarkdown(a.filename);
    const sec = getSection(doc.content, a.section);
    if (sec === undefined) throw new WorkItemActionError(`文件「${a.filename}」沒有「## ${a.section}」這一段；可用段落：${listKeys(doc.content)}`);
    return okReply({ workItemId: id, doc: a.filename, section: a.section, content: sec, sectionSha256: sectionSha256(sec), sha256: doc.sha256 });
  }
  return okReply({ workItemId: id, doc: a.filename, exists: doc.exists, content: doc.content, sha256: doc.sha256 });
}

/** 歷史例外只能由既有系統的工作項目在 SA 確認前新增（新功能不得新增例外）；寫入前比對新舊內容。 */
async function guardLegacyAdditions(projectDir: string, filename: string, a: WorkItemArgs, status: Awaited<ReturnType<typeof loadWorkItem>>["status"]): Promise<void> {
  const before = (await readProjectDoc(projectDir, filename)).content;
  const after = a.section !== undefined ? replaceSection(before, a.section, a.content ?? "") : (a.content ?? "");
  const problem = legacyExceptionAdditionProblem(before, after, status);
  if (problem) throw new WorkItemActionError(problem);
}

/**
 * 跨模組請求被改成「已受理」「已拒絕」要由對象模組負責人本人確認：by:"human"、reason（使用者原話）、confirmedOwner（負責人姓名，
 * 模組地圖上有登記負責人時必須相符）。程式無法驗證對話對象的真實身分，這裡擋的是 AI 不經使用者自己受理或拒絕，並留下紀錄。
 */
async function guardRequestDecisions(projectDir: string, filename: string, a: WorkItemArgs): Promise<Array<{ request: string; from: string | null; to: string; owner: string; quote: string }>> {
  const before = (await readProjectDoc(projectDir, filename)).content;
  const after = a.section !== undefined ? replaceSection(before, a.section, a.content ?? "") : (a.content ?? "");
  const decisions = requestDecisions(before, after);
  if (decisions.length === 0) return [];
  const list = decisions.map((d) => `${d.request.workItemId}→${d.request.module}（${d.to}）`).join("、");
  const quote = (a.reason ?? "").trim();
  const owner = (a.confirmedOwner ?? "").trim();
  if (a.by !== "human") throw new WorkItemActionError(`跨模組請求改成「已受理」「已拒絕」要由對象模組負責人本人確認（${list}）：帶 by="human"、reason（使用者原話）與 confirmedOwner（負責人姓名）；AI 不能自己受理或拒絕`);
  if (quote.length < 2) throw new WorkItemActionError(`受理或拒絕跨模組請求要附使用者原話：reason 至少 2 字（${list}）`);
  if (owner === "") throw new WorkItemActionError(`受理或拒絕跨模組請求要填 confirmedOwner（對象模組負責人姓名；${list}）`);
  const map = await readProjectDoc(projectDir, MODULE_MAP_FILE).catch(() => null);
  const owners = new Map((map && map.exists ? parseModuleMap(map.content) : []).map((m) => [m.name, m.owner] as const));
  for (const d of decisions) {
    const expected = owners.get(d.request.module);
    if (expected && expected !== owner) throw new WorkItemActionError(`對象模組「${d.request.module}」登記的負責人是「${expected}」，不是「${owner}」；受理或拒絕要由負責人本人確認（模組地圖有誤請先更新）`);
  }
  return decisions.map((d) => ({ request: `${d.request.workItemId}｜${d.request.module}｜${d.request.content}`, from: d.from ?? null, to: d.to, owner, quote }));
}

/** project_doc_write：整份寫入；帶 expectedSha256 時與目前版本不符會拒絕（回 conflict:true）。 */
export async function handleProjectDocWrite(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId, filename } = need("project_doc_write", a, ["workItemId", "filename"]);
  if (typeof a.content !== "string") throw new WorkItemActionError("action=project_doc_write 缺少必填參數：content");
  assertName(filename);
  const { id, dir, projectDir, status } = await projectDirOf(workItemId);
  if (filename === LEGACY_EXCEPTIONS_FILE) await guardLegacyAdditions(projectDir, filename, a, status);
  const decisionRecords = filename === CROSS_REQUESTS_FILE ? await guardRequestDecisions(projectDir, filename, a) : [];
  let result;
  let content = a.content;
  let before = filename === MODULE_MAP_FILE ? (await readProjectDoc(projectDir, filename)).content : "";
  if (a.section !== undefined) {
    ({ result, content, before } = await writeSection(projectDir, filename, a.section, a.content, a.expectedSectionSha256));
  } else {
    if (filename === SYSTEM_DESIGN_FILE) guardSystemDesignGrowth(filename, (await readProjectDoc(projectDir, filename)).content, a.content);
    try {
      result = await writeProjectDoc(projectDir, filename, a.content, a.expectedSha256 !== undefined ? { expectedSha256: a.expectedSha256 } : {});
    } catch (e) {
      if (e instanceof ProjectDocConflictError) throw new WorkItemActionError(e.message, { conflict: true });
      throw new WorkItemActionError(errorMessage(e));
    }
  }
  if (result.changed) {
    const at = new Date().toISOString();
    const updated = await updateStatus(id, (s) => ({ ...s, project_doc_changes: [...(s.project_doc_changes ?? []), { doc: filename, at, sha256: result.sha256 }].slice(-MAX_RECORDED_CHANGES), ...(decisionRecords.length > 0 ? { request_decisions: [...(s.request_decisions ?? []), ...decisionRecords.map((d) => ({ ...d, at }))].slice(-MAX_RECORDED_CHANGES) } : {}) }));
    // 索引列出專案層文件；更新失敗不影響寫入，只附警告
    const indexWarning = await refreshIndexDoc({ dir, status: updated });
    const mapProblems = filename === MODULE_MAP_FILE ? [...moduleMapProblems(parseModuleMap(content), parseGlossary(content)), ...capabilityProblems(parseModuleMap(content)), ...glossaryProblems(parseGlossary(content)), ...scenarioProblems(parseModuleMap(content), parseScenarios(content)), ...contractExampleProblems(parseModuleMap(content), parseContractExamples(content)), ...interfaceConditionProblems(content)] : [];
    const capacityProblems = filename === CAPACITY_FILE ? capacityDocProblems(parseCapacityAssumptions(content)) : [];
    const permissionProblems = filename === PERMISSION_FILE ? permissionDocProblems(parsePermissionCodes(content)) : [];
    const legacyProblems = filename === LEGACY_EXCEPTIONS_FILE ? legacyExceptionProblems(content) : [];
    const requestProblems = filename === CROSS_REQUESTS_FILE ? await crossRequestDocProblems(projectDir, content) : [];
    const bpmnProblems = filename === BPMN_FILE ? await checkBpmn(content) : [];
    const bpmnView = filename === BPMN_FILE ? await writeBpmnView(projectDir, content) : {};
    const sizeWarnings = filename === SYSTEM_DESIGN_FILE ? systemDesignSizeWarnings(content) : [];
    const notices = filename === MODULE_MAP_FILE ? interfaceChangeNotices(before, content) : [];
    return okReply({ workItemId: id, doc: filename, sha256: result.sha256, bytes: result.bytes, changed: result.changed, ...(mapProblems.length > 0 ? { moduleMapWarnings: mapProblems } : {}), ...(notices.length > 0 ? { interfaceChangeNotices: notices } : {}), ...(capacityProblems.length > 0 ? { capacityWarnings: capacityProblems } : {}), ...(permissionProblems.length > 0 ? { permissionCodeWarnings: permissionProblems } : {}), ...(legacyProblems.length > 0 ? { legacyExceptionWarnings: legacyProblems } : {}), ...(requestProblems.length > 0 ? { crossModuleRequestWarnings: requestProblems } : {}), ...(bpmnProblems.length > 0 ? { bpmnWarnings: bpmnProblems } : {}), ...bpmnView, ...(sizeWarnings.length > 0 ? { systemDesignWarnings: sizeWarnings } : {}), ...(indexWarning ? { indexWarning } : {}) });
  }
  return okReply({ workItemId: id, doc: filename, sha256: result.sha256, bytes: result.bytes, changed: result.changed });
}
