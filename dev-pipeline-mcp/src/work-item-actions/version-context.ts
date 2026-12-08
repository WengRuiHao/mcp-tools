import type { TicketStatus } from "../pipeline-store.js";
import { registeredRevisionUnit } from "../revision-unit-store.js";
import type { VersionRowContext } from "../workflow/version-row-check.js";

type RowBaseline = { sa?: number; sd?: number; docs?: Record<string, number> };
type ContextStatus = Pick<TicketStatus, "version_row_baseline" | "project_dir" | "based_on">;

/**
 * 實際生效的列數上限：一般工作項目是第一次 write 記下的列數；承接案（based_on）的承接文件改為「承接當下列數 + 1」
 * （保留舊列、只准新增一列），承接來源沒有的文件（例如新增的資料表文件）仍用第一次 write 的基準。
 */
export function effectiveRowBaseline(status: Pick<TicketStatus, "version_row_baseline" | "based_on">): RowBaseline | undefined {
  const recorded = status.version_row_baseline;
  const inherited = status.based_on?.inherited_rows;
  if (!inherited) return recorded;
  const plusOne = (n: number | undefined): number | undefined => (n === undefined ? undefined : n + 1);
  const sa = plusOne(inherited.sa) ?? recorded?.sa;
  const sd = plusOne(inherited.sd) ?? recorded?.sd;
  const docs = { ...(recorded?.docs ?? {}), ...Object.fromEntries(Object.entries(inherited.docs ?? {}).map(([k, v]) => [k, v + 1])) };
  return { ...(sa !== undefined ? { sa } : {}), ...(sd !== undefined ? { sd } : {}), ...(Object.keys(docs).length > 0 ? { docs } : {}) };
}

/** 這份文件的列數是承接來的（承接案的基準固定，不用第一次 write 記錄）。 */
export const isInheritedRowKey = (status: Pick<TicketStatus, "based_on">, key: "sa" | "sd" | string): boolean => {
  const inherited = status.based_on?.inherited_rows;
  if (!inherited) return false;
  return key === "sa" || key === "sd" ? inherited[key] !== undefined : inherited.docs?.[key] !== undefined;
};

/** 交件檢查要用的版本管控歷程脈絡：列數上限，加上專案登記的修訂單位（沒登記為 null）與承接案的承接列數。 */
export async function versionContextFor(status: ContextStatus): Promise<{ versionRowBaseline: RowBaseline | undefined; revisionUnit: string | null; inheritedRows: RowBaseline | undefined; basedOn: boolean }> {
  return { versionRowBaseline: effectiveRowBaseline(status), revisionUnit: await registeredRevisionUnit(status.project_dir), inheritedRows: status.based_on?.inherited_rows, basedOn: status.based_on !== undefined };
}

/** write 當下檢查單一文件（sa 或 sd）用的脈絡。 */
export async function versionRowContextFor(status: ContextStatus, which: "sa" | "sd"): Promise<VersionRowContext> {
  const c = await versionContextFor(status);
  return { baselineRows: c.versionRowBaseline?.[which], revisionUnit: c.revisionUnit, inheritedRows: c.inheritedRows?.[which] };
}
