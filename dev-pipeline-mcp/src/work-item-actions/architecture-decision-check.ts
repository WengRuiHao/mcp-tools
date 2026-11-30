import { readFile } from "node:fs/promises";
import path from "node:path";
import { getSection } from "../doc-sections.js";
import { readProjectDoc } from "../project-docs-store.js";
import { architectureSource } from "../workflow/architecture-check.js";
import { checkSystemLayer } from "../workflow/system-layer-check.js";

export const ARCH_DECISIONS_FILE = "architecture-decisions.md";
export const archDecisionSectionKey = (workItemId: string): string => `決策：${workItemId}`;

/**
 * 架構師交件時對專案層架構決策書的要求（只對 arch-pre／arch-post）：
 * 1. 本工作項目的決策段落（「## 決策：<編號>」，標題以外至少一行字）：全新系統（arch-pre）一律要求；既有系統（arch-post）只有「架構來源」是全新決策才要求。
 * 2. 系統層補充五節（部署拓樸、容量規劃、災難復原、外部系統整合、舊系統遷移）：兩種角色都要求，一個專案寫一次，寫過就通過。
 * 其他角色、讀不到專案目錄回空陣列；arch-post 的 architecture.md 讀不到或看不出來源時整個略過（由內容檢查先回報）。
 */
export async function architectureDecisionProblems(projectDir: string | null | undefined, workItemId: string, roleId: string, dir?: string): Promise<string[]> {
  if ((roleId !== "arch-pre" && roleId !== "arch-post") || !projectDir) return [];
  let needDecision = true;
  if (roleId === "arch-post") {
    const arch = dir ? await readFile(path.join(dir, "architecture.md"), "utf-8").catch(() => undefined) : undefined;
    const source = arch === undefined ? undefined : architectureSource(arch);
    if (source === undefined) return [];
    needDecision = source === "new";
  }
  const doc = await readProjectDoc(projectDir, ARCH_DECISIONS_FILE).catch(() => null);
  const content = doc && doc.exists ? doc.content : undefined;
  const out: string[] = [];
  const key = archDecisionSectionKey(workItemId);
  const body = (content === undefined ? undefined : getSection(content, key))?.split(/\r?\n/).slice(1).filter((l) => l.trim() !== "") ?? [];
  if (needDecision && body.length === 0) {
    out.push(`${roleId === "arch-pre" ? "全新系統" : "既有系統有新決策"}的架構決策要寫進專案層 ${ARCH_DECISIONS_FILE}：用 work_item action=project_doc_write filename=${ARCH_DECISIONS_FILE} section="${key}"，content 是「## ${key}」加上決策內容（資料庫、MQ、一致性、分區與鎖與各自的理由）；該段已存在要帶 expectedSectionSha256`);
  }
  const system = checkSystemLayer(content);
  if (system.length > 0) out.push(`專案層 ${ARCH_DECISIONS_FILE} 還缺系統層補充（高風險要求，一個專案寫一次，每節用 project_doc_write 帶 section 寫入，不適用要寫理由）：${system.join("；")}`);
  return out;
}
