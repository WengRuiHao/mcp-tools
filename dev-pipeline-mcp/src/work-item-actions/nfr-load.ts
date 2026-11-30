import { loadProjectFlowOverride } from "../workflow/load.js";
import { resolveNfrItems } from "../workflow/nfr-items.js";

/** 專案的非功能需求項目與被移除的預設項目；沒有專案目錄、沒有 flow.json、flow.json 讀不到都退回預設 9 項（flow.json 壞掉會在別處被回報）。 */
export async function loadNfrConfig(projectDir: string | null | undefined): Promise<ReturnType<typeof resolveNfrItems>> {
  const override = projectDir ? await loadProjectFlowOverride(projectDir).catch(() => null) : null;
  return resolveNfrItems(override);
}
