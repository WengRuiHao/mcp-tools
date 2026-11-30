import { CROSS_REQUESTS_FILE, parseCrossRequests } from "../cross-module-requests.js";
import { decommissionImpact } from "../decommission.js";
import { MODULE_MAP_FILE, parseModuleMap } from "../module-map.js";
import { readProjectDoc } from "../project-docs-store.js";
import { findModuleOverlaps } from "../work-item-modules.js";
import { WorkItemActionError, need, okReply, type ToolReply } from "./common.js";
import { loadWorkItem } from "./context.js";
import type { WorkItemArgs } from "./schema.js";

/** decommission_check：唯讀。列出下線某模組會牽動的依賴方、介面使用者、資料表、進行中功能與待處理請求；canDecommission=false 時不要下線。 */
export async function handleDecommissionCheck(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId } = need("decommission_check", a, ["workItemId"]);
  const name = a.module?.trim();
  if (!name) throw new WorkItemActionError("action=decommission_check 缺少必填參數：module（要下線的模組名稱）");
  const ctx = await loadWorkItem(workItemId);
  const projectDir = ctx.status.project_dir;
  if (!projectDir) throw new WorkItemActionError(`工作項目「${ctx.id}」沒有記錄專案目錄，無法讀取模組地圖`);
  const map = await readProjectDoc(projectDir, MODULE_MAP_FILE);
  if (!map.exists) throw new WorkItemActionError(`專案沒有模組地圖（${MODULE_MAP_FILE}），無法判斷下線影響`);
  const requests = await readProjectDoc(projectDir, CROSS_REQUESTS_FILE).catch(() => null);
  const impact = decommissionImpact(parseModuleMap(map.content), name, {
    activeWorkItems: (await findModuleOverlaps(projectDir, ctx.id, [name])).map((o) => ({ workItemId: o.workItemId, title: o.title })),
    requests: requests && requests.exists ? parseCrossRequests(requests.content) : [],
  });
  return okReply({ workItemId: ctx.id, ...impact });
}
