import { parseSections } from "./doc-sections.js";

export const SYSTEM_DESIGN_FILE = "system-design.md";
/** 單一「## 段落」行數上限（軟性）。 */
export const MAX_SYSTEM_DESIGN_SECTION_LINES = 150;
/** 整份文件大小上限（軟性，bytes）。 */
export const MAX_SYSTEM_DESIGN_BYTES = 24 * 1024;

const TRIM_HINT = "請精簡，只留系統層說明（系統與模組組成、呼叫關係、設定與金鑰機制、閘道與部署、系統層風險與限制）；就地修改既有段落、刪除過時內容，不寫歷程與「為什麼這樣定」";

/** system-design.md 過長的軟性警示（不擋寫入）；空陣列＝正常。 */
export function systemDesignSizeWarnings(content: string): string[] {
  const out: string[] = [];
  const bytes = Buffer.byteLength(content, "utf-8");
  if (bytes > MAX_SYSTEM_DESIGN_BYTES) out.push(`${SYSTEM_DESIGN_FILE} 整份 ${Math.ceil(bytes / 1024)}KB，超過約 ${MAX_SYSTEM_DESIGN_BYTES / 1024}KB：${TRIM_HINT}`);
  for (const s of parseSections(content)) {
    const lines = content.slice(s.start, s.end).trimEnd().split(/\r\n|\r|\n/).length;
    if (lines > MAX_SYSTEM_DESIGN_SECTION_LINES) out.push(`${SYSTEM_DESIGN_FILE}「## ${s.key}」共 ${lines} 行，超過約 ${MAX_SYSTEM_DESIGN_SECTION_LINES} 行：${TRIM_HINT}`);
  }
  return out;
}
