import { readFile } from "node:fs/promises";
import path from "node:path";
import { hardcodedRoleWarnings } from "../workflow/permission-check.js";
import { authorizationApplies } from "./observability-scope.js";

/** SD 交件警告：SD 內出現寫死角色或身分條件的說法。授權檢查不適用、沒有 SD 或 flow.json 壞掉時回空陣列（壞掉的 flow.json 由交件檢查回報）。 */
export async function hardcodedRoleWarningsFor(dir: string, sdFile: string, highRisk: boolean, projectDir: string | null | undefined): Promise<string[]> {
  if (!(await authorizationApplies(highRisk, projectDir).catch(() => false))) return [];
  const sd = await readFile(path.join(dir, sdFile), "utf-8").catch(() => undefined);
  return sd === undefined ? [] : hardcodedRoleWarnings(sd).map((w) => `授權寫死（只警告）：${w}`);
}
