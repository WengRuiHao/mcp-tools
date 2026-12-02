import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { MODULE_MAP_FILE, blockedByUnfinishedSystemModules, checkCalledContracts, parseContractExamples, checkModulesDeclared, checkCrossModuleCalls, checkScenarioTests, checkSdScenarios, checkTableOwnership, parseCrossModuleCalls, parseGlossary, parseModuleMap, parseScenarios, parseSdScenarioNames } from "../module-map.js";
import { readProjectDoc } from "../project-docs-store.js";
import { SA_CAPABILITY_SECTION, SD_CAPABILITY_SECTION, checkSaCapabilities, parseCapabilityRefs, unfinishedCapabilityDependencies } from "../capability.js";
import { findModuleOverlaps, isMultiModuleProject, unfinishedDependencies } from "../work-item-modules.js";
import { WorkItemActionError } from "./common.js";

const SD_CONFIRM_GATE = "sd-confirm";

/** 專案開了 multiModule 且已有模組地圖才回傳解析結果；否則 null（不檢查）。 */
async function loadMap(projectDir: string | null | undefined, highRisk = false) {
  if (!projectDir || !(await isMultiModuleProject(projectDir, highRisk))) return null;
  const doc = await readProjectDoc(projectDir, MODULE_MAP_FILE);
  return doc.exists ? Object.assign(parseModuleMap(doc.content), { glossary: parseGlossary(doc.content), scenarios: parseScenarios(doc.content), examples: parseContractExamples(doc.content) }) : null;
}

async function tableNames(dir: string): Promise<string[]> {
  const files = await readdir(path.join(dir, "TableSchema")).catch(() => [] as string[]);
  return files.filter((f) => f.endsWith(".md") && f !== "system-er.md").map((f) => f.slice(0, -3));
}

/** SD 交件：宣告的模組要在模組地圖、動到的資料表要屬於宣告的模組。沒開 multiModule、沒有地圖、沒宣告模組都略過。 */
export async function sdModuleMapProblems(dir: string, projectDir: string | null | undefined, modules: readonly string[] | undefined, highRisk = false): Promise<string[]> {
  if (!modules || modules.length === 0) return [];
  const map = await loadMap(projectDir, highRisk);
  if (!map) return [];
  const sd = await readFile(path.join(dir, "03-sd.md"), "utf-8").catch(() => "");
  const calls = parseCrossModuleCalls(sd);
  const contracts = highRisk ? checkCalledContracts(calls, map.examples, modules) : [];
  return [...contracts, ...checkModulesDeclared(map, modules),...checkTableOwnership(map, await tableNames(dir), modules, map.glossary), ...checkCrossModuleCalls(map, parseCrossModuleCalls(sd), modules), ...checkSdScenarios(map.scenarios, parseSdScenarioNames(sd))].map((v) => `模組地圖檢查未通過：${v}`);
}

/** SA 交件：「## 完成的能力」宣告的能力要存在於模組地圖，且屬於本工作項目宣告的模組。沒開多模組、沒有地圖、沒宣告模組、沒寫這一節都略過。 */
export async function saCapabilityProblems(dir: string, projectDir: string | null | undefined, modules: readonly string[] | undefined, highRisk = false): Promise<string[]> {
  if (!modules || modules.length === 0) return [];
  const map = await loadMap(projectDir, highRisk);
  if (!map) return [];
  const refs = parseCapabilityRefs(await readFile(path.join(dir, "01-sa.md"), "utf-8").catch(() => ""), SA_CAPABILITY_SECTION);
  return checkSaCapabilities(map, refs, modules).map((v) => `SA 能力宣告檢查未通過：${v}`);
}

/** 測試交件：SD 宣告所屬的跨模組情境，每個都要有端到端整合測試並掛需求編號。條件同 sdModuleMapProblems，SD 沒寫情境節就不檢查。 */
export async function scenarioTestProblems(dir: string, projectDir: string | null | undefined, modules: readonly string[] | undefined, highRisk = false): Promise<string[]> {
  if (!modules || modules.length === 0) return [];
  const map = await loadMap(projectDir, highRisk);
  if (!map) return [];
  const names = parseSdScenarioNames(await readFile(path.join(dir, "03-sd.md"), "utf-8").catch(() => ""));
  if (names.length === 0) return [];
  const test = await readFile(path.join(dir, "test.md"), "utf-8").catch(() => "");
  return checkScenarioTests(names, test).map((v) => `情境測試檢查未通過：${v}`);
}

/** SD 確認時尚未解除的依賴問題：依賴的工作項目未完成、所屬模組依賴的系統模組未完成。沒開 multiModule 或沒宣告就是空陣列。 */
export async function dependencyProblems(status: { project_dir?: string | null; modules?: string[]; depends_on?: string[]; high_risk?: boolean }, dir?: string): Promise<string[]> {
  const problems: string[] = [];
  if (status.depends_on?.length && status.project_dir && (await isMultiModuleProject(status.project_dir, status.high_risk === true).catch(() => false))) {
    for (const d of await unfinishedDependencies(status)) problems.push(`依賴的工作項目 ${d.workItemId}${d.title ? `（${d.title}）` : ""}未完成（還沒通過最終驗收），不能進入實作`);
  }
  if (status.modules && status.modules.length > 0) {
    const map = await loadMap(status.project_dir, status.high_risk === true);
    if (map) problems.push(...blockedByUnfinishedSystemModules(map, status.modules));
    // SD「## 依賴能力」：依賴的是哪項能力，不是整個模組
    const sd = map && dir ? await readFile(path.join(dir, "03-sd.md"), "utf-8").catch(() => "") : "";
    if (map && sd) problems.push(...unfinishedCapabilityDependencies(map, parseCapabilityRefs(sd, SD_CAPABILITY_SECTION)));
  }
  return problems;
}

/** 進入實作的把關：SD 確認時，依賴的工作項目或所屬模組依賴的系統模組還沒完成，AI 不能代確認；使用者本人確認視為臨時放行（原話記在關卡紀錄，並登記到 release-register.md）。 */
export async function requireDependenciesReady(status: { project_dir?: string | null; modules?: string[]; depends_on?: string[]; high_risk?: boolean }, gateId: string, by: string, decision: string, dir?: string): Promise<void> {
  if (gateId !== SD_CONFIRM_GATE || by !== "agent" || decision !== "confirmed") return;
  const problems = await dependencyProblems(status, dir);
  if (problems.length > 0) throw new WorkItemActionError(`關卡「${gateId}」：${problems.join("；")}。先完成依賴；真的要先做，請使用者本人確認（by="human"，reason 附使用者原話與放行理由；可用 releaseDue 指定預計補齊日期，預設 30 天後）。`);
}

/** 使用者本人在 SD 確認放行時要登記的依賴問題；不是放行情境回空陣列。 */
export async function releaseProblems(status: { project_dir?: string | null; modules?: string[]; depends_on?: string[]; high_risk?: boolean }, gateId: string, by: string, decision: string, dir?: string): Promise<string[]> {
  if (gateId !== SD_CONFIRM_GATE || by !== "human" || decision !== "confirmed") return [];
  return dependencyProblems(status, dir);
}

/** 最終驗收通過後的提示：宣告的模組在地圖上還是「開發中」、且已沒有其他進行中的功能宣告它，提醒由人把狀態改成已完成（不自動改寫人寫的文件）。沒開 multiModule、沒有地圖、沒宣告模組都回空陣列。 */
export async function moduleCompletionHints(projectDir: string | null | undefined, selfId: string, modules: readonly string[] | undefined, highRisk = false): Promise<string[]> {
  if (!projectDir || !modules || modules.length === 0) return [];
  const map = await loadMap(projectDir, highRisk);
  if (!map) return [];
  const stillBusy = new Set((await findModuleOverlaps(projectDir, selfId, modules)).flatMap((o) => o.modules));
  return modules
    .filter((name) => map.some((m) => m.name === name && !m.finished) && !stillBusy.has(name))
    .map((name) => `模組「${name}」在 ${MODULE_MAP_FILE} 的狀態還是開發中，目前沒有其他進行中的功能宣告它；若能力都齊了，請把狀態改為已完成（可用 project_doc_write 帶 section 只改那一段）`);
}
