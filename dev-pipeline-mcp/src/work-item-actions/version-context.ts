import type { TicketStatus } from "../pipeline-store.js";
import { registeredRevisionUnit } from "../revision-unit-store.js";
import type { VersionRowContext } from "../workflow/version-row-check.js";

/** 交件檢查要用的版本管控歷程脈絡：第一次 write 記下的列數基準，加上專案登記的修訂單位（沒登記為 null）。 */
export async function versionContextFor(status: Pick<TicketStatus, "version_row_baseline" | "project_dir">): Promise<{ versionRowBaseline: { sa?: number; sd?: number } | undefined; revisionUnit: string | null }> {
  return { versionRowBaseline: status.version_row_baseline, revisionUnit: await registeredRevisionUnit(status.project_dir) };
}

/** write 當下檢查單一文件（sa 或 sd）用的脈絡。 */
export async function versionRowContextFor(status: Pick<TicketStatus, "version_row_baseline" | "project_dir">, which: "sa" | "sd"): Promise<VersionRowContext> {
  const c = await versionContextFor(status);
  return { baselineRows: c.versionRowBaseline?.[which], revisionUnit: c.revisionUnit };
}
