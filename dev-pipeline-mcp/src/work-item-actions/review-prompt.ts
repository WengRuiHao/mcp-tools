/**
 * 審查員說明書的動態附加段落（批次 3）。審查員不是流程角色，說明書本體不動（有字數上限測試鎖定），
 * 依工作項目條件附加：高風險擴大 scopeSplit 判準；可觀測性適用時加「出事只看日誌能否還原」一問；授權適用時加授權審查問題。
 * 附加段落合計不超過 MAX_SECTION_CHARS，由測試鎖定。
 */
import { MAX_SECTION_CHARS } from "./high-risk-prompt.js";

export interface ReviewerFlags {
  highRisk: boolean;
  observability: boolean;
  authorization: boolean;
}

export function reviewerHighRiskSection(): string {
  return [
    "## 高風險需求：scopeSplit 擴大判準",
    "除模組切分外，下列技術取捨若「尚未經使用者決定」也申報 scopeSplit=true（錯了會一路重工）：是否引入 MQ 與傳遞語意（至少一次、至多一次）、一致性模型（強一致、最終一致）、分區鍵、鎖策略（樂觀、悲觀）、快取一致策略、換資料庫引擎。",
    "- 反例：架構決策書寫明「沿用現有」，或使用者已記錄的決定涵蓋，不申報。",
  ].join("\n");
}

export function reviewerObservabilitySection(): string {
  return [
    "## 可觀測性：審查多一問",
    "出事時只看日誌與稽核，能還原發生了什麼嗎？SD 的日誌事件要涵蓋每支 API 進出、每個失敗分支、外部呼叫、重要寫入結果；寫入類 API 要有稽核事件或「不需稽核」的站得住的理由。不足就 rejected。",
  ].join("\n");
}

export function reviewerAuthorizationSection(): string {
  return [
    "## 授權：審查多一問",
    "權限碼有綁對資源與動作嗎（不是全部共用同一個碼）？公開 API 的理由站得住嗎？敏感欄位的儲存方式與讀取權限合理嗎？SD 有沒有寫死角色？有疑慮就 rejected。",
  ].join("\n");
}

/** 依條件組出審查員的動態附加段落（沒有條件成立就回空陣列，說明書逐字不變）。 */
export function reviewerDynamicSections(flags: ReviewerFlags): string[] {
  return [
    ...(flags.highRisk ? [reviewerHighRiskSection()] : []),
    ...(flags.observability ? [reviewerObservabilitySection()] : []),
    ...(flags.authorization ? [reviewerAuthorizationSection()] : []),
  ];
}

export { MAX_SECTION_CHARS };
