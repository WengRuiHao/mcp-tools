import { loadProjectFlowOverride } from "../workflow/load.js";

/**
 * 高併發設計層的檢查是否適用於這個工作項目：高風險一律適用；一般需求要專案 flow.json 開了對應開關才適用
 * （預設關，關閉時輸出與檢查逐字不變）。沒有專案目錄、沒有檔案、沒有欄位都是關；
 * flow.json 壞掉時丟錯（不悄悄當成關），由呼叫端回報。
 */
async function switchApplies(key: "observability" | "authorization", highRisk: boolean, projectDir: string | null | undefined): Promise<boolean> {
  if (highRisk) return true;
  if (!projectDir) return false;
  return (await loadProjectFlowOverride(projectDir))?.[key] === true;
}

/** 可觀測性與稽核檢查（SD 日誌事件與稽核事件表、SA 業務事件、驗證師抽查）：flow.json 的 observability。 */
export const observabilityApplies = (highRisk: boolean, projectDir: string | null | undefined): Promise<boolean> => switchApplies("observability", highRisk, projectDir);

/** 認證授權檢查（SD 每支 API 的權限碼、SA 授權資源與動作、權限碼登記表）：flow.json 的 authorization。 */
export const authorizationApplies = (highRisk: boolean, projectDir: string | null | undefined): Promise<boolean> => switchApplies("authorization", highRisk, projectDir);
