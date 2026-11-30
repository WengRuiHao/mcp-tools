import { isRootCauseLayer, rootCauseFollowUp } from "../postmortem.js";

/** 事後檢討才有的回覆欄位（kind、rootCauseLayer、後續處理提示）；一般需求（沒有根因層）回空物件，回覆不多任何欄位。 */
export function postmortemFields(rootCauseLayer: string | undefined): { kind?: "postmortem"; rootCauseLayer?: string; postmortemFollowUp?: string } {
  if (rootCauseLayer === undefined || !isRootCauseLayer(rootCauseLayer)) return {};
  return { kind: "postmortem", rootCauseLayer, postmortemFollowUp: rootCauseFollowUp(rootCauseLayer) };
}
