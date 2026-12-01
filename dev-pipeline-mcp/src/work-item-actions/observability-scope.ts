import { loadProjectFlowOverride } from "../workflow/load.js";

/**
 * 可觀測性檢查（SD 日誌事件表、SA 必須查得到的業務事件）是否適用於這個工作項目：
 * 高風險一律適用；一般需求要專案 flow.json 開了 observability 才適用（預設關，關閉時輸出與檢查逐字不變）。
 * 沒有專案目錄、沒有檔案、沒有欄位都是關；flow.json 壞掉時丟錯（不悄悄當成關），由呼叫端回報。
 */
export async function observabilityApplies(highRisk: boolean, projectDir: string | null | undefined): Promise<boolean> {
  if (highRisk) return true;
  if (!projectDir) return false;
  return (await loadProjectFlowOverride(projectDir))?.observability === true;
}
