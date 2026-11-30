import { getSection } from "../doc-sections.js";
import { readProjectDoc } from "../project-docs-store.js";

export const ARCH_DECISIONS_FILE = "architecture-decisions.md";
export const archDecisionSectionKey = (workItemId: string): string => `決策：${workItemId}`;

/** 全新系統的架構師（arch-pre）交件時，專案層架構決策書要有本工作項目的決策段落且有內容（標題以外至少一行字）。其他角色、讀不到專案目錄都回空陣列。 */
export async function architectureDecisionProblems(projectDir: string | null | undefined, workItemId: string, roleId: string): Promise<string[]> {
  if (roleId !== "arch-pre" || !projectDir) return [];
  const key = archDecisionSectionKey(workItemId);
  const doc = await readProjectDoc(projectDir, ARCH_DECISIONS_FILE).catch(() => null);
  const section = doc && doc.exists ? getSection(doc.content, key) : undefined;
  const body = section?.split(/\r?\n/).slice(1).filter((l) => l.trim() !== "") ?? [];
  if (body.length > 0) return [];
  return [`全新系統的架構決策要寫進專案層 ${ARCH_DECISIONS_FILE}：用 work_item action=project_doc_write filename=${ARCH_DECISIONS_FILE} section="${key}"，content 是「## ${key}」加上決策內容（資料庫、MQ、一致性、分區與鎖與各自的理由）；該段已存在要帶 expectedSectionSha256`];
}
