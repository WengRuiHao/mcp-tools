import { REVIEWER_PROMPT, REVIEWER_ROLE_ID } from "../prompts-spec-first/reviewer.js";
import { getSpecFirstRolePrompt } from "../prompts-spec-first.js";
import { loadProjectFlowOverride } from "../workflow/load.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { loadWorkItem } from "./context.js";
import { SA_ROLE_ID, decisionsAfterSa, decisionsOf, decisionsPromptSection, saDecisionsPromptSection, uncovered } from "./decisions.js";
import { highRiskPromptSection } from "./high-risk-prompt.js";
import { multiModulePromptSection } from "./multi-module-prompt.js";
import { loadNfrConfig } from "./nfr-load.js";
import { nfrPromptSection } from "./nfr-prompt.js";
import { failureModePromptSection } from "./failure-mode-prompt.js";
import { businessEventPromptSection, logEventPromptSection } from "./log-event-prompt.js";
import { observabilityApplies } from "./observability-scope.js";
import { readPendingQuestions } from "./sa-notes-questions.js";
import type { WorkItemArgs } from "./schema.js";

export async function handleRolePrompt(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId, roleId } = need("role_prompt", a, ["workItemId", "roleId"]);
  const ctx = await loadWorkItem(workItemId);
  // 審查員不是流程角色（不在角色清單、不計入驗收），只有說明書；不附專案角色補充說明
  if (roleId === REVIEWER_ROLE_ID) {
    const section = decisionsPromptSection(decisionsOf(ctx.status), uncovered(await readPendingQuestions(ctx.dir), decisionsOf(ctx.status)), decisionsAfterSa(ctx.status).length);
    return okReply({ workItemId: ctx.id, roleId, hasProjectRoleNotes: false, hasProjectGuide: false, prompt: section ? `${REVIEWER_PROMPT}\n${section}\n` : REVIEWER_PROMPT });
  }
  let projectNotes: string | undefined;
  let projectGuide: { title: string; text: string } | undefined;
  if (ctx.status.project_dir) {
    try {
      const override = await loadProjectFlowOverride(ctx.status.project_dir);
      projectNotes = override?.roles?.[roleId]?.roleNotes;
      if (roleId === "mockup-designer" && override?.styleGuide) projectGuide = { title: "專案畫面風格規範（styleGuide）", text: override.styleGuide };
      if (roleId === "tech-selector" && override?.techGuide) projectGuide = { title: "專案技術規範（techGuide）", text: override.techGuide };
    } catch (e) {
      throw new WorkItemActionError(`專案 flow.json 無法使用：${errorMessage(e)}`);
    }
  }
  let prompt: string;
  try {
    prompt = getSpecFirstRolePrompt(roleId, { workItemDir: ctx.dir, ...(projectNotes ? { roleNotes: projectNotes } : {}), ...(projectGuide ? { projectGuide } : {}) });
  } catch (e) {
    throw new WorkItemActionError(errorMessage(e));
  }
  if (roleId === SA_ROLE_ID) {
    const saSection = saDecisionsPromptSection(decisionsOf(ctx.status));
    if (saSection) prompt = `${prompt}\n${saSection}\n`;
  }
  if (ctx.status.high_risk === true) {
    const hrSection = highRiskPromptSection(roleId);
    if (hrSection) prompt = `${prompt}\n${hrSection}\n`;
    if (roleId === "sd-analyst") prompt = `${prompt}\n${failureModePromptSection()}\n`;
    if (roleId === SA_ROLE_ID) prompt = `${prompt}\n${nfrPromptSection((await loadNfrConfig(ctx.status.project_dir)).items)}\n`;
  }
  if ((roleId === SA_ROLE_ID || roleId === "sd-analyst") && (await observabilityApplies(ctx.status.high_risk === true, ctx.status.project_dir).catch(() => false))) {
    prompt = `${prompt}\n${roleId === SA_ROLE_ID ? businessEventPromptSection() : logEventPromptSection()}\n`;
  }
  if (ctx.status.modules && ctx.status.modules.length > 0) {
    const mmSection = multiModulePromptSection(roleId);
    if (mmSection) prompt = `${prompt}\n${mmSection}\n`;
  }
  return okReply({ workItemId: ctx.id, roleId, hasProjectRoleNotes: projectNotes !== undefined, hasProjectGuide: projectGuide !== undefined, prompt });
}
