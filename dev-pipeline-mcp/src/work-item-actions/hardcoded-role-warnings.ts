import { readFile } from "node:fs/promises";
import path from "node:path";
import { hardcodedRoleWarnings } from "../workflow/permission-check.js";
import { parseSensitiveFields, sensitiveLogWarnings } from "../workflow/sensitive-check.js";
import { authorizationApplies } from "./observability-scope.js";

/** SD 交件警告：SD 內出現寫死角色或身分條件的說法。授權檢查不適用、沒有 SD 或 flow.json 壞掉時回空陣列（壞掉的 flow.json 由交件檢查回報）。 */
export async function hardcodedRoleWarningsFor(dir: string, sdFile: string, highRisk: boolean, projectDir: string | null | undefined): Promise<string[]> {
  if (!(await authorizationApplies(highRisk, projectDir).catch(() => false))) return [];
  const sd = await readFile(path.join(dir, sdFile), "utf-8").catch(() => undefined);
  return sd === undefined ? [] : hardcodedRoleWarnings(sd).map((w) => `授權寫死（只警告）：${w}`);
}

/** SD 交件警告：日誌事件提到 SA 標的敏感欄位（日誌不得寫入敏感欄位）。授權檢查不適用、沒有 SA／SD 或 flow.json 壞掉時回空陣列。 */
export async function sensitiveLogWarningsFor(dir: string, sdFile: string, saFile: string, highRisk: boolean, projectDir: string | null | undefined): Promise<string[]> {
  if (!(await authorizationApplies(highRisk, projectDir).catch(() => false))) return [];
  const [sd, sa] = await Promise.all([readFile(path.join(dir, sdFile), "utf-8").catch(() => undefined), readFile(path.join(dir, saFile), "utf-8").catch(() => undefined)]);
  return sd === undefined || sa === undefined ? [] : sensitiveLogWarnings(sd, parseSensitiveFields(sa)).map((w) => `敏感資料寫進日誌（只警告）：${w}`);
}
