// 事後檢討類型（批次 1M）：上線後的事故以工作項目處理，建立時必填「根因落在哪一層」，依根因層提示後續要改哪份文件。不改關卡流程。
export const ROOT_CAUSE_LAYERS = ["需求", "設計", "模組邊界", "系統"] as const;
export type RootCauseLayer = (typeof ROOT_CAUSE_LAYERS)[number];
export const WORK_ITEM_KINDS = ["postmortem"] as const;
export type WorkItemKind = (typeof WORK_ITEM_KINDS)[number];

export const isRootCauseLayer = (v: string): v is RootCauseLayer => (ROOT_CAUSE_LAYERS as readonly string[]).includes(v);

const FOLLOW_UP: Record<RootCauseLayer, string> = {
  需求: "根因在需求：退回 SA 重新確認需求或畫面（只有影響需求或畫面才要使用者本人確認），再依序更新 SD 與測試",
  設計: "根因在設計：修改 SD 並填影響範圍（只影響 SD 要寫一句理由），追溯矩陣重跑，補上能擋住這類事故的測試",
  模組邊界: "根因在模組邊界：更新專案層 module-map.md（資料擁有權、依賴或對外介面，結構性變更要使用者本人確認），必要時登記跨模組請求",
  系統: "根因在系統層：更新專案層 architecture-decisions.md（技術取捨、部署、容量或災難復原），系統層決策要使用者本人確認",
};

export const rootCauseFollowUp = (layer: RootCauseLayer): string => FOLLOW_UP[layer];
