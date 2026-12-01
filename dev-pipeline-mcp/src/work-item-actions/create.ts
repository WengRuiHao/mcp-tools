import { createWorkItem } from "../work-item-store.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { multiModuleFieldsFor, prepareDependsOn } from "../work-item-modules.js";
import { loadProjectFlowOverride } from "../workflow/load.js";
import { loadWorkItem } from "./context.js";
import type { WorkItemArgs } from "./schema.js";
import { postmortemFields } from "./postmortem-fields.js";
import { refreshIndexDoc } from "./index-doc.js";
import { buildView, nextBlock } from "./view.js";

export async function handleCreate(a: WorkItemArgs): Promise<ToolReply> {
  const f = need("create", a, ["projectDir", "title", "requirement", "baseline", "scope", "hasDb"]);
  let created;
  try {
    const guides = await loadProjectFlowOverride(f.projectDir).catch((e) => {
      throw new Error(`專案 flow.json 無法使用：${errorMessage(e)}`);
    });
    const multiModule = a.highRisk === true || guides?.multiModule === true;
    const dependsOn = a.dependsOn !== undefined ? await prepareDependsOn(f.projectDir, null, a.dependsOn, multiModule) : undefined;
    created = await createWorkItem({
      ...f,
      workflow: "spec-first",
      ...(a.highRisk !== undefined ? { highRisk: a.highRisk } : {}),
      ...(a.itemKind !== undefined ? { kind: a.itemKind } : {}),
      ...(a.rootCauseLayer !== undefined ? { rootCauseLayer: a.rootCauseLayer } : {}),
      ...(a.modules !== undefined || dependsOn !== undefined ? { multiModule } : {}),
      ...(a.modules !== undefined ? { modules: a.modules } : {}),
      ...(dependsOn !== undefined ? { dependsOn } : {}),
      ...(a.styleSource !== undefined ? { styleSource: a.styleSource } : {}),
      ...(a.techSource !== undefined ? { techSource: a.techSource } : {}),
      ...(a.renewal !== undefined ? { renewal: a.renewal } : {}),
      hasStyleGuide: guides?.styleGuide !== undefined,
      hasTechGuide: guides?.techGuide !== undefined,
    });
  } catch (e) {
    throw new WorkItemActionError(`建立工作項目失敗：${errorMessage(e)}`);
  }
  const base = { workItemId: created.id, dir: created.dir, baseline: f.baseline, scope: f.scope, hasDb: f.hasDb, ...(a.highRisk === true ? { highRisk: true } : {}), ...postmortemFields(a.itemKind === "postmortem" ? a.rootCauseLayer : undefined), styleSource: created.styleSource, techSource: created.techSource };
  try {
    const ctx = await loadWorkItem(created.id);
    const v = await buildView(ctx);
    const indexWarning = await refreshIndexDoc({ dir: ctx.dir, status: ctx.status }, { def: v.def, overrideApplied: v.overrideApplied });
    return okReply({ ...base, ...(await multiModuleFieldsFor(ctx.id, ctx.status)), ...(indexWarning ? { indexWarning } : {}), ...nextBlock(v) });
  } catch (e) {
    return okReply({ ...base, warning: `已建立，但無法計算第一步建議：${errorMessage(e)}；修正後用 get 重新查詢。` });
  }
}
