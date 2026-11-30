import { readFile } from "node:fs/promises";
import path from "node:path";
import { getSection } from "../doc-sections.js";
import { readProjectDoc } from "../project-docs-store.js";
import { architectureSource } from "../workflow/architecture-check.js";

export const ARCH_DECISIONS_FILE = "architecture-decisions.md";
export const archDecisionSectionKey = (workItemId: string): string => `決策：${workItemId}`;

/**
 * 架構師交件時，專案層架構決策書要有本工作項目的決策段落且有內容（標題以外至少一行字）：
 * 全新系統（arch-pre）一律要求；既有系統（arch-post）只有 architecture.md 的「架構來源」是全新決策才要求（沿用現有不用寫）。
 * 其他角色、讀不到專案目錄、architecture.md 讀不到或看不出來源（交給內容檢查回報）都回空陣列。
 */
export async function architectureDecisionProblems(projectDir: string | null | undefined, workItemId: string, roleId: string, dir?: string): Promise<string[]> {
  if ((roleId !== "arch-pre" && roleId !== "arch-post") || !projectDir) return [];
  if (roleId === "arch-post") {
    const arch = dir ? await readFile(path.join(dir, "architecture.md"), "utf-8").catch(() => undefined) : undefined;
    if (arch === undefined || architectureSource(arch) !== "new") return [];
  }
  const key = archDecisionSectionKey(workItemId);
  const doc = await readProjectDoc(projectDir, ARCH_DECISIONS_FILE).catch(() => null);
  const section = doc && doc.exists ? getSection(doc.content, key) : undefined;
  const body = section?.split(/\r?\n/).slice(1).filter((l) => l.trim() !== "") ?? [];
  if (body.length > 0) return [];
  return [`${roleId === "arch-pre" ? "全新系統" : "既有系統有新決策"}的架構決策要寫進專案層 ${ARCH_DECISIONS_FILE}：用 work_item action=project_doc_write filename=${ARCH_DECISIONS_FILE} section="${key}"，content 是「## ${key}」加上決策內容（資料庫、MQ、一致性、分區與鎖與各自的理由）；該段已存在要帶 expectedSectionSha256`];
}
