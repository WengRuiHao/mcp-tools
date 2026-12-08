import { createWorkItem } from "../work-item-store.js";
import { SETUP_REVISION_UNIT } from "../overview-prompts.js";
import { resolveRevisionUnit } from "../revision-unit-store.js";
import { textResult } from "../shared.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { multiModuleFieldsFor, prepareDependsOn } from "../work-item-modules.js";
import { loadProjectFlowOverride } from "../workflow/load.js";
import { loadWorkItem } from "./context.js";
import type { WorkItemArgs } from "./schema.js";
import { postmortemFields } from "./postmortem-fields.js";
import { refreshIndexDoc } from "./index-doc.js";
import { copyFromSource, resolveBasedOnSource } from "./based-on.js";
import { buildView, nextBlock } from "./view.js";

export async function handleCreate(a: WorkItemArgs): Promise<ToolReply> {
  const f = need("create", a, ["projectDir", "title", "requirement", "baseline", "scope", "hasDb"]);
  const unit = await resolveRevisionUnit(f.projectDir).catch(() => null);
  if (unit?.asked !== true) {
    return textResult({ success: false, needsInput: true, message: "這套系統還沒登記過 SA／SD 的修訂單位，尚未建立工作項目。", projectDir: f.projectDir, instructions: SETUP_REVISION_UNIT });
  }
  if (a.basedOn !== undefined && a.itemKind !== undefined) throw new WorkItemActionError("basedOn 不能搭配 itemKind（事後檢討、模組下線不走承接）。");
  const basedOn = a.basedOn !== undefined ? await resolveBasedOnSource(f.projectDir, a.basedOn).catch((e) => { throw e instanceof WorkItemActionError ? e : new WorkItemActionError(errorMessage(e)); }) : undefined;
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
      ...(a.itemKind !== undefined ? { kind: a.itemKind } : basedOn ? { kind: "change" } : {}),
      ...(a.rootCauseLayer !== undefined ? { rootCauseLayer: a.rootCauseLayer } : {}),
      ...(a.module !== undefined ? { decommissionModule: a.module } : {}),
      ...(a.modules !== undefined || dependsOn !== undefined || a.itemKind === "decommission" ? { multiModule } : {}),
      ...(a.itemKind === "decommission" && a.module !== undefined ? { modules: [a.module.trim()] } : a.modules !== undefined ? { modules: a.modules } : {}),
      ...(dependsOn !== undefined ? { dependsOn } : {}),
      ...(a.styleSource !== undefined ? { styleSource: a.styleSource } : {}),
      ...(a.techSource !== undefined ? { techSource: a.techSource } : {}),
      ...(a.renewal !== undefined ? { renewal: a.renewal } : {}),
      ...(basedOn ? { prepare: async (dir: string) => ({ based_on: await copyFromSource(basedOn, dir) }) } : {}),
      hasStyleGuide: guides?.styleGuide !== undefined,
      hasTechGuide: guides?.techGuide !== undefined,
    });
  } catch (e) {
    throw new WorkItemActionError(`建立工作項目失敗：${errorMessage(e)}`);
  }
  const base = { workItemId: created.id, dir: created.dir, baseline: f.baseline, scope: f.scope, hasDb: f.hasDb, revisionUnit: unit.value, ...(basedOn ? { basedOn: basedOn.id, ...(basedOn.warnings.length > 0 ? { basedOnWarnings: basedOn.warnings } : {}) } : {}), ...(a.highRisk === true ? { highRisk: true } : {}), ...postmortemFields(a.itemKind === "postmortem" ? a.rootCauseLayer : undefined), ...(a.itemKind === "decommission" ? { kind: "decommission", decommissionModule: a.module?.trim(), decommissionHint: "下線類型：SA 要寫「## 下線範圍與理由」與「## 資料處理」（移交給某模組，或封存後刪除並寫備份方式）；用 decommission_check 看影響清單，仍有依賴方會擋住 SD 確認；SD 確認要負責人本人確認（by=human、reason 原話、confirmedOwner）；最終驗收後模組在地圖自動標為已下線" } : {}), styleSource: created.styleSource, techSource: created.techSource };
  try {
    const ctx = await loadWorkItem(created.id);
    const v = await buildView(ctx);
    const indexWarning = await refreshIndexDoc({ dir: ctx.dir, status: ctx.status }, { def: v.def, overrideApplied: v.overrideApplied });
    return okReply({ ...base, ...(await multiModuleFieldsFor(ctx.id, ctx.status)), ...(indexWarning ? { indexWarning } : {}), ...nextBlock(v) });
  } catch (e) {
    return okReply({ ...base, warning: `已建立，但無法計算第一步建議：${errorMessage(e)}；修正後用 get 重新查詢。` });
  }
}
