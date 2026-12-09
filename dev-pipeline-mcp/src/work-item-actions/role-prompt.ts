import { REVIEWER_PROMPT, REVIEWER_ROLE_ID } from "../prompts-spec-first/reviewer.js";
import { getSpecFirstRolePrompt } from "../prompts-spec-first.js";
import { loadProjectFlowOverride } from "../workflow/load.js";
import { WorkItemActionError, errorMessage, need, okReply, type ToolReply } from "./common.js";
import { loadWorkItem } from "./context.js";
import { SA_ROLE_ID, decisionsAfterSa, decisionsOf, decisionsPromptSection, saDecisionsPromptSection, uncovered } from "./decisions.js";
import { highRiskPromptSection } from "./high-risk-prompt.js";
import { multiModulePromptSection } from "./multi-module-prompt.js";
import { basedOnPromptSection, basedOnReviewerSection } from "./based-on-view.js";
import { lengthDisciplineSection } from "./length-discipline-prompt.js";
import { loadNfrConfig } from "./nfr-load.js";
import { nfrPromptSection } from "./nfr-prompt.js";
import { failureModePromptSection } from "./failure-mode-prompt.js";
import { decommissionSaPromptSection, authResourcePromptSection, businessEventPromptSection, logEventPromptSection, logVerifyPromptSection, permissionPromptSection } from "./log-event-prompt.js";
import { authorizationApplies, observabilityApplies } from "./observability-scope.js";
import { reviewerDynamicSections } from "./review-prompt.js";
import { readPendingQuestions } from "./sa-notes-questions.js";
import type { WorkItemArgs } from "./schema.js";

/** 可觀測性適用時（高風險或專案開了 observability）各角色附加的說明段落。 */
const OBSERVABILITY_PROMPTS: Readonly<Record<string, () => string>> = {
  [SA_ROLE_ID]: businessEventPromptSection,
  "sd-analyst": logEventPromptSection,
  verifier: logVerifyPromptSection,
};

/** 授權檢查適用時（高風險或專案開了 authorization）各角色附加的說明段落。 */
const AUTHORIZATION_PROMPTS: Readonly<Record<string, () => string>> = {
  [SA_ROLE_ID]: authResourcePromptSection,
  "sd-analyst": permissionPromptSection,
};

export async function handleRolePrompt(a: WorkItemArgs): Promise<ToolReply> {
  const { workItemId, roleId } = need("role_prompt", a, ["workItemId", "roleId"]);
  const ctx = await loadWorkItem(workItemId);
  // 審查員不是流程角色（不在角色清單、不計入驗收），只有說明書；不附專案角色補充說明
  if (roleId === REVIEWER_ROLE_ID) {
    const section = decisionsPromptSection(decisionsOf(ctx.status), uncovered(await readPendingQuestions(ctx.dir), decisionsOf(ctx.status)), decisionsAfterSa(ctx.status).length);
    const reviewerHighRisk = ctx.status.high_risk === true;
    const [reviewerObservability, reviewerAuthorization] = await Promise.all([observabilityApplies(reviewerHighRisk, ctx.status.project_dir).catch(() => false), authorizationApplies(reviewerHighRisk, ctx.status.project_dir).catch(() => false)]);
    const dynamic = [...reviewerDynamicSections({ highRisk: reviewerHighRisk, observability: reviewerObservability, authorization: reviewerAuthorization }), ...(basedOnReviewerSection(ctx.status) ? [basedOnReviewerSection(ctx.status) as string] : [])];
    const base = section ? `${REVIEWER_PROMPT}\n${section}\n` : REVIEWER_PROMPT;
    return okReply({ workItemId: ctx.id, roleId, hasProjectRoleNotes: false, hasProjectGuide: false, prompt: dynamic.length > 0 ? `${base}\n${dynamic.join("\n\n")}\n` : base });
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
  const lengthSection = lengthDisciplineSection(roleId);
  if (lengthSection) prompt = `${prompt}\n${lengthSection}\n`;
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
  const observabilityPrompt = OBSERVABILITY_PROMPTS[roleId];
  if (observabilityPrompt && (await observabilityApplies(ctx.status.high_risk === true, ctx.status.project_dir).catch(() => false))) {
    prompt = `${prompt}\n${observabilityPrompt()}\n`;
  }
  if (roleId === SA_ROLE_ID && ctx.status.kind === "decommission") prompt = `${prompt}
${decommissionSaPromptSection(ctx.status.decommission_module)}
`;
  const authorizationPrompt = AUTHORIZATION_PROMPTS[roleId];
  if (authorizationPrompt && (await authorizationApplies(ctx.status.high_risk === true, ctx.status.project_dir).catch(() => false))) {
    prompt = `${prompt}
${authorizationPrompt()}
`;
  }
  const basedOnSection = basedOnPromptSection(roleId, ctx.status);
  if (basedOnSection) prompt = `${prompt}\n${basedOnSection}\n`;
  if (ctx.status.modules && ctx.status.modules.length > 0) {
    const mmSection = multiModulePromptSection(roleId);
    if (mmSection) prompt = `${prompt}\n${mmSection}\n`;
  }
  return okReply({ workItemId: ctx.id, roleId, hasProjectRoleNotes: projectNotes !== undefined, hasProjectGuide: projectGuide !== undefined, prompt });
}
