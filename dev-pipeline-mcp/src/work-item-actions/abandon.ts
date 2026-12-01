import { CROSS_REQUESTS_FILE, withdrawRequestsOf, type CrossRequest } from "../cross-module-requests.js";
import { MODULE_MAP_FILE, parseModuleMap } from "../module-map.js";
import { updateStatus } from "../pipeline-store.js";
import { readProjectDoc, writeProjectDoc } from "../project-docs-store.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { loadWorkItem } from "./context.js";
import type { WorkItemArgs } from "./schema.js";

const MIN_REASON_CHARS = 4;
const FINAL_ACCEPTANCE_GATE = "final-acceptance";

/** 提出方放棄時，把它沒結案的跨模組請求自動標為「已撤回」；寫入失敗不影響放棄，改回 warning。回傳被撤回的請求與要通知的負責人。 */
async function withdrawRequests(projectDir: string, workItemId: string): Promise<{ withdrawn: Array<{ module: string; content: string; owner: string | null }>; warning?: string }> {
  try {
    const doc = await readProjectDoc(projectDir, CROSS_REQUESTS_FILE);
    if (!doc.exists) return { withdrawn: [] };
    const { text, withdrawn } = withdrawRequestsOf(doc.content, workItemId);
    if (withdrawn.length === 0) return { withdrawn: [] };
    await writeProjectDoc(projectDir, CROSS_REQUESTS_FILE, text, doc.sha256 !== null ? { expectedSha256: doc.sha256 } : {});
    const map = await readProjectDoc(projectDir, MODULE_MAP_FILE).catch(() => null);
    const owners = new Map((map && map.exists ? parseModuleMap(map.content) : []).map((m) => [m.name, m.owner ?? null] as const));
    return { withdrawn: withdrawn.map((r: CrossRequest) => ({ module: r.module, content: r.content, owner: owners.get(r.module) ?? null })) };
  } catch (e) {
    return { withdrawn: [], warning: `工作項目已標為放棄，但自動撤回跨模組請求失敗：${errorMessage(e)}；請手動把 ${workItemId} 的請求在 ${CROSS_REQUESTS_FILE} 改成「狀態：已撤回」` };
  }
}

/** abandon：把工作項目標為放棄（需求取消、不再做），提出的跨模組請求自動撤回並回報要通知的對象模組負責人；已通過最終驗收的不能放棄；重複放棄回同一筆紀錄。 */
export async function handleAbandon(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId } = need("abandon", a, ["workItemId"]);
  const reason = (a.reason ?? "").trim();
  if (reason.length < MIN_REASON_CHARS) throw new WorkItemActionError(`action=abandon 的 reason 必填（至少 ${MIN_REASON_CHARS} 字，寫放棄的原因）`);
  const ctx = await loadWorkItem(workItemId);
  if (ctx.status.abandoned) return okReply({ workItemId: ctx.id, alreadyAbandoned: true, abandoned: ctx.status.abandoned });
  const decision = ctx.status.work_item_progress?.gates?.[FINAL_ACCEPTANCE_GATE]?.decision;
  if (decision === "confirmed" || decision === "passed") throw new WorkItemActionError(`工作項目「${ctx.id}」已通過最終驗收，不能放棄；要下線或回頭改請另開工作項目`);
  const abandoned = { at: new Date().toISOString(), reason };
  await updateStatus(ctx.id, (s) => ({ ...s, abandoned }));
  const w = ctx.status.project_dir ? await withdrawRequests(ctx.status.project_dir, ctx.id) : { withdrawn: [] as Array<{ module: string; content: string; owner: string | null }> };
  const notify = [...new Set(w.withdrawn.map((r) => `${r.owner ?? "（地圖上沒有登記負責人）"}（模組：${r.module}）`))];
  return okReply({
    workItemId: ctx.id,
    abandoned,
    ...(w.withdrawn.length > 0 ? { withdrawnRequests: w.withdrawn, notifyOwners: notify } : {}),
    ...(w.warning ? { warning: w.warning } : {}),
    note: "放棄後，這個工作項目不再計入其他功能的模組重疊警告；它仍留在清單中供查閱，沒有被刪除。",
  });
}
