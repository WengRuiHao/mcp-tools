import { MODULE_MAP_FILE, parseModuleMap } from "../module-map.js";
import { MIGRATION_FILE, allocateMigration, parseRegistry, scriptId, serializeRegistry } from "../migration-registry.js";
import { ProjectDocConflictError, readProjectDoc, writeProjectDoc } from "../project-docs-store.js";
import { isMultiModuleProject } from "../work-item-modules.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { loadWorkItem } from "./context.js";
import type { WorkItemArgs } from "./schema.js";

const MAX_RETRIES = 3;

/** allocate_migration：為這個工作項目的資料庫結構異動腳本向專案層登記表領一個編號（按資料擁有者模組分流）。重複呼叫（同工作項目、同模組、同說明）回同一個編號。 */
export async function handleAllocateMigration(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId, module } = need("allocate_migration", a, ["workItemId", "module"]);
  const note = a.note?.trim() ?? "";
  const ctx = await loadWorkItem(workItemId);
  const projectDir = ctx.status.project_dir;
  if (!projectDir) throw new WorkItemActionError(`工作項目「${ctx.id}」沒有記錄專案目錄，無法存取登記表`);
  if (!(await isMultiModuleProject(projectDir, ctx.status.high_risk === true))) throw new WorkItemActionError("專案沒有開啟 multiModule（flow.json 的 multiModule:true；高風險需求不需要開），不使用遷移腳本編號登記表");
  const name = module.trim();
  if (!ctx.status.modules?.includes(name)) throw new WorkItemActionError(`模組「${name}」不是這個工作項目宣告的模組（宣告：${ctx.status.modules?.join("、") || "無"}）；只能替自己動到的模組領編號，跨模組的結構變更請走跨模組請求`);
  const map = await readProjectDoc(projectDir, MODULE_MAP_FILE);
  if (map.exists && !parseModuleMap(map.content).some((m) => m.name === name)) throw new WorkItemActionError(`模組「${name}」不在模組地圖，請先登記`);
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const doc = await readProjectDoc(projectDir, MIGRATION_FILE);
    let registry;
    try {
      registry = parseRegistry(doc.exists ? doc.content : undefined);
    } catch (e) {
      throw new WorkItemActionError(errorMessage(e));
    }
    const r = allocateMigration(registry, { module: name, workItemId: ctx.id, note, at: new Date().toISOString() });
    if (!r.reused) {
      try {
        await writeProjectDoc(projectDir, MIGRATION_FILE, serializeRegistry(r.registry), doc.sha256 !== null ? { expectedSha256: doc.sha256 } : {});
      } catch (e) {
        if (e instanceof ProjectDocConflictError) continue; // 別人剛領了號：重新讀取再發
        throw new WorkItemActionError(errorMessage(e));
      }
    }
    return okReply({ workItemId: ctx.id, module: name, number: r.entry.number, scriptId: scriptId(name, r.entry.number), reused: r.reused, registry: MIGRATION_FILE });
  }
  throw new WorkItemActionError("登記表正被頻繁寫入，重試仍失敗；請稍後重試", { conflict: true });
}
