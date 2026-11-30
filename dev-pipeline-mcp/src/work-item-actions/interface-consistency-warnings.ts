import { readFile } from "node:fs/promises";
import path from "node:path";
import { MODULE_MAP_FILE } from "../module-map.js";
import { readProjectDoc } from "../project-docs-store.js";
import { interfaceConsistencyWarnings } from "../workflow/interface-consistency-check.js";

/** 高風險 SD 交件警告：SD 失敗模式表與專案層模組地圖介面執行條件不一致。沒有專案目錄、地圖或 SD 時回空陣列。 */
export async function interfaceConsistencyWarningsFor(dir: string, sdFile: string, projectDir: string | null | undefined, highRisk: boolean): Promise<string[]> {
  if (!highRisk || !projectDir) return [];
  const [sd, map] = await Promise.all([readFile(path.join(dir, sdFile), "utf-8").catch(() => undefined), readProjectDoc(projectDir, MODULE_MAP_FILE).catch(() => null)]);
  if (sd === undefined || !map || !map.exists) return [];
  return interfaceConsistencyWarnings(sd, map.content).map((w) => `介面執行條件不一致（只警告）：${w}`);
}
