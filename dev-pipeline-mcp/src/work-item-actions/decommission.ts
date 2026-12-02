import { CROSS_REQUESTS_FILE, parseCrossRequests } from "../cross-module-requests.js";
import { decommissionImpact, markModuleDecommissioned, type DecommissionImpact } from "../decommission.js";
import { MODULE_MAP_FILE, parseModuleMap } from "../module-map.js";
import { readProjectDoc, writeProjectDoc } from "../project-docs-store.js";
import { findModuleOverlaps } from "../work-item-modules.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { loadWorkItem } from "./context.js";
import type { WorkItemArgs } from "./schema.js";

const SD_CONFIRM_GATE = "sd-confirm";
const FINAL_ACCEPTANCE_GATE = "final-acceptance";

/** 讀模組地圖與請求，算出下線某模組的影響清單；沒有模組地圖回 null。selfId 是發問的工作項目（不算「進行中的其他功能」）。 */
async function loadImpact(projectDir: string, selfId: string, name: string): Promise<{ impact: DecommissionImpact; owner: string | undefined } | null> {
  const map = await readProjectDoc(projectDir, MODULE_MAP_FILE);
  if (!map.exists) return null;
  const requests = await readProjectDoc(projectDir, CROSS_REQUESTS_FILE).catch(() => null);
  const mods = parseModuleMap(map.content);
  const impact = decommissionImpact(mods, name, {
    activeWorkItems: (await findModuleOverlaps(projectDir, selfId, [name])).map((o) => ({ workItemId: o.workItemId, title: o.title })),
    requests: requests && requests.exists ? parseCrossRequests(requests.content) : [],
  });
  return { impact, owner: mods.find((m) => m.name === name)?.owner };
}

/** decommission_check：唯讀。列出下線某模組會牽動的依賴方、介面使用者、資料表、進行中功能與待處理請求；canDecommission=false 時不要下線。 */
export async function handleDecommissionCheck(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId } = need("decommission_check", a, ["workItemId"]);
  const name = a.module?.trim();
  if (!name) throw new WorkItemActionError("action=decommission_check 缺少必填參數：module（要下線的模組名稱）");
  const ctx = await loadWorkItem(workItemId);
  const projectDir = ctx.status.project_dir;
  if (!projectDir) throw new WorkItemActionError(`工作項目「${ctx.id}」沒有記錄專案目錄，無法讀取模組地圖`);
  const loaded = await loadImpact(projectDir, ctx.id, name);
  if (!loaded) throw new WorkItemActionError(`專案沒有模組地圖（${MODULE_MAP_FILE}），無法判斷下線影響`);
  return okReply({ workItemId: ctx.id, ...loaded.impact });
}

type DecommissionStatus = { kind?: string | undefined; decommission_module?: string | undefined; project_dir?: string | null | undefined };

/**
 * 下線類型的 SD 確認關卡：仍有依賴方、介面使用者、進行中功能或待處理請求就擋住（不接受放行）；
 * 通過條件之後還要對象模組負責人本人確認：by="human"、reason（使用者原話）、confirmedOwner（負責人姓名，與模組地圖登記一致）。
 * 不是下線類型、不是 SD 確認、不是確認決定就略過。
 */
export async function requireDecommissionReady(status: DecommissionStatus, selfId: string, gateId: string, by: string, decision: string, confirmedOwner: string | undefined): Promise<void> {
  if (status.kind !== "decommission" || gateId !== SD_CONFIRM_GATE || decision !== "confirmed") return;
  const name = status.decommission_module;
  if (!name || !status.project_dir) throw new WorkItemActionError("下線工作項目沒有記錄要下線的模組或專案目錄，無法檢查下線影響");
  const loaded = await loadImpact(status.project_dir, selfId, name);
  if (!loaded) throw new WorkItemActionError(`關卡「${gateId}」：專案沒有模組地圖（${MODULE_MAP_FILE}），無法判斷下線「${name}」的影響`);
  if (!loaded.impact.canDecommission) throw new WorkItemActionError(`關卡「${gateId}」：模組「${name}」還不能下線：${loaded.impact.blockers.join("；")}。先處理完這些牽動，再確認；下線不接受放行。`);
  if (by !== "human") throw new WorkItemActionError(`關卡「${gateId}」：下線模組「${name}」要由模組負責人本人確認（by="human"，reason 附使用者原話，confirmedOwner 填負責人姓名）；AI 不可代確認`);
  const owner = (confirmedOwner ?? "").trim();
  if (owner === "") throw new WorkItemActionError(`關卡「${gateId}」：下線要填 confirmedOwner（模組「${name}」負責人姓名${loaded.owner ? `，地圖登記：${loaded.owner}` : ""}）`);
  if (loaded.owner && loaded.owner !== owner) throw new WorkItemActionError(`關卡「${gateId}」：模組「${name}」登記的負責人是「${loaded.owner}」，不是「${owner}」；下線要由負責人本人確認`);
}

/** 下線工作項目最終驗收通過後：把模組地圖裡該模組的狀態自動改成「已下線」（條目保留不刪除）；失敗不影響驗收，改回 warning。 */
export async function markDecommissionedAfterAcceptance(status: DecommissionStatus, gateId: string, decision: string): Promise<{ decommissionMarked?: { module: string }; decommissionWarning?: string; decommissionFollowUp?: string }> {
  if (status.kind !== "decommission" || gateId !== FINAL_ACCEPTANCE_GATE || decision !== "confirmed") return {};
  const name = status.decommission_module;
  if (!name || !status.project_dir) return {};
  try {
    const map = await readProjectDoc(status.project_dir, MODULE_MAP_FILE);
    if (!map.exists) return { decommissionWarning: `最終驗收已通過，但專案沒有模組地圖（${MODULE_MAP_FILE}），沒有標記「${name}」為已下線` };
    const next = markModuleDecommissioned(map.content, name);
    if (next === null) return { decommissionWarning: `最終驗收已通過，但模組地圖找不到「## 模組：${name}」，沒有標記為已下線` };
    await writeProjectDoc(status.project_dir, MODULE_MAP_FILE, next, map.sha256 !== null ? { expectedSha256: map.sha256 } : {});
    return { decommissionMarked: { module: name }, decommissionFollowUp: `模組「${name}」已標為已下線（條目保留）。請另外確認：它的對外介面、權限碼（permission-codes.md）標為廢止，資料已依 SA 的「資料處理」移交或封存刪除。` };
  } catch (e) {
    return { decommissionWarning: `最終驗收已通過，但把模組「${name}」標為已下線時失敗：${errorMessage(e)}；請手動在 ${MODULE_MAP_FILE} 把狀態改成「已下線」` };
  }
}
