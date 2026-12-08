import { updateStatus } from "../pipeline-store.js";
import { SA_FILE_NAME } from "../workflow/sa-image-check.js";
import { SD_FILE_NAME } from "../workflow/sd-structure-check.js";
import { checkVersionRowCount, checkVersionRowRules, countVersionRows } from "../workflow/version-row-check.js";
import type { WorkItemContext } from "./context.js";
import { effectiveRowBaseline, isInheritedRowKey, versionRowContextFor } from "./version-context.js";

const DOC_KEYS: Readonly<Record<string, "sa" | "sd">> = { [SA_FILE_NAME]: "sa", [SD_FILE_NAME]: "sd" };
/** 資料表結構文件與系統 ER 圖（TableSchema/<名稱>.md）：只套列數基準，不套修訂說明／修訂單位規則。 */
const SCHEMA_DOC_RE = /^TableSchema\/[A-Za-z0-9_-]+\.md$/;

/**
 * SA／SD write 後：第一次成功寫入時，把「版本管控歷程」列數記進工作項目狀態（原子寫入）當基準；
 * 之後列數變少會下修基準，變多則回報違規（write 不擋，done／重檢會擋）。回傳軟性警告（空陣列＝沒問題）。
 * 記錄失敗不影響 write（沒記到只會讓下次 write 當成第一次）。
 */
export async function versionRowWarnings(ctx: WorkItemContext, filename: string, content: string): Promise<string[]> {
  if (SCHEMA_DOC_RE.test(filename)) return schemaDocWarnings(ctx, filename, content);
  const which = DOC_KEYS[filename];
  if (!which) return [];
  const rows = countVersionRows(content);
  const rowCtx = await versionRowContextFor(ctx.status, which);
  const warnings = checkVersionRowRules(content, filename, rowCtx);
  if (rows !== null && !isInheritedRowKey(ctx.status, which) && (rowCtx.baselineRows === undefined || rows < rowCtx.baselineRows)) {
    try {
      await updateStatus(ctx.id, (s) => ({ ...s, version_row_baseline: { ...(s.version_row_baseline ?? {}), [which]: Math.min(rows, s.version_row_baseline?.[which] ?? rows) } }));
    } catch {
      // 忽略：下次 write 會再記
    }
  }
  return warnings;
}

/** 資料表結構文件／系統 ER 圖 write 後：同 SA／SD，第一次記列數基準、之後超過回報、變少下修。 */
async function schemaDocWarnings(ctx: WorkItemContext, filename: string, content: string): Promise<string[]> {
  const rows = countVersionRows(content);
  const baseline = effectiveRowBaseline(ctx.status)?.docs?.[filename];
  const warnings = checkVersionRowCount(content, filename, baseline);
  if (rows !== null && !isInheritedRowKey(ctx.status, filename) && (baseline === undefined || rows < baseline)) {
    try {
      await updateStatus(ctx.id, (s) => {
        const prev = s.version_row_baseline ?? {};
        const docs = prev.docs ?? {};
        return { ...s, version_row_baseline: { ...prev, docs: { ...docs, [filename]: Math.min(rows, docs[filename] ?? rows) } } };
      });
    } catch {
      // 忽略：下次 write 會再記
    }
  }
  return warnings;
}
