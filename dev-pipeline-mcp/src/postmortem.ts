// 事後檢討類型（批次 1M）：上線後的事故以工作項目處理，建立時必填「根因落在哪一層」，依根因層提示後續要改哪份文件。不改關卡流程。
export const ROOT_CAUSE_LAYERS = ["需求", "設計", "模組邊界", "系統"] as const;
export type RootCauseLayer = (typeof ROOT_CAUSE_LAYERS)[number];
export const WORK_ITEM_KINDS = ["postmortem", "decommission"] as const;
export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];

export const isRootCauseLayer = (v: string): v is RootCauseLayer => (ROOT_CAUSE_LAYERS as readonly string[]).includes(v);

const FOLLOW_UP: Record<RootCauseLayer, string> = {
  需求: "根因在需求：退回 SA 重新確認需求或畫面（只有影響需求或畫面才要使用者本人確認），再依序更新 SD 與測試",
  設計: "根因在設計：修改 SD 並填影響範圍（只影響 SD 要寫一句理由），追溯矩陣重跑，補上能擋住這類事故的測試",
  模組邊界: "根因在模組邊界：更新專案層 module-map.md（資料擁有權、依賴或對外介面，結構性變更要使用者本人確認），必要時登記跨模組請求",
  系統: "根因在系統層：更新專案層 architecture-decisions.md（技術取捨、部署、容量或災難復原），系統層決策要使用者本人確認",
};

export const rootCauseFollowUp = (layer: RootCauseLayer): string => FOLLOW_UP[layer];

/** 根因層對應的專案層文件：根因在模組邊界或系統層的事後檢討，最終驗收前一定要真的更新過這份文件（需求、設計層由本工作項目自己的 SA／SD 承載）。 */
export const FOLLOW_UP_DOC: Partial<Record<RootCauseLayer, string>> = {
  模組邊界: "module-map.md",
  系統: "architecture-decisions.md",
};

/**
 * 事後檢討的最終驗收檢查：根因層需要更新專案層文件，但這個工作項目沒有寫過它，就回說明（擋住確認）；
 * 不是事後檢討、根因在需求或設計、或已寫過文件都回 null。
 */
export function postmortemFollowUpProblem(status: { kind?: string | undefined; root_cause_layer?: string | undefined; project_doc_changes?: ReadonlyArray<{ doc: string }> | undefined }): string | null {
  if (status.kind !== "postmortem" || status.root_cause_layer === undefined || !isRootCauseLayer(status.root_cause_layer)) return null;
  const doc = FOLLOW_UP_DOC[status.root_cause_layer];
  if (doc === undefined || status.project_doc_changes?.some((c) => c.doc === doc)) return null;
  return `事後檢討的根因落在「${status.root_cause_layer}」，最終驗收前必須更新專案層 ${doc}（用 project_doc_write 寫入，${status.root_cause_layer === "系統" ? "系統層決策要使用者本人確認" : "結構性變更要使用者本人確認"}）；這個工作項目還沒有寫過這份文件`;
}
