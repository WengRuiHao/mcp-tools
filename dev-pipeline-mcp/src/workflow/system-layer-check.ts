// 架構決策書（專案層 architecture-decisions.md）的系統層補充五節檢查（批次 1b-b）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 高風險才要求、一個專案寫一次；每節可寫「不適用」但要有理由。內容寫得好不好由使用者確認時判斷。
import { parseSections } from "../doc-sections.js";
import { headingMatches } from "./heading-match.js";
import { isBareNone, meaningful } from "./architecture-check.js";

export interface SystemLayerSection {
  label: string;
  hint: string;
}

export const SYSTEM_LAYER_SECTIONS: readonly SystemLayerSection[] = [
  { label: "部署拓樸", hint: "環境、機器數量與分工、網路連接" },
  { label: "容量規劃", hint: "預期使用量與成長、各元件上限（接非功能需求的目標數字）" },
  { label: "災難復原", hint: "備份頻率、可接受的最長中斷時間、最大資料遺失量、還原演練" },
  { label: "外部系統整合", hint: "每個外部系統的介面、逾時與重試、對方當機時的處理" },
  { label: "舊系統遷移", hint: "資料搬移方式、新舊並行期間、驗證方法、退回方式；沒有舊系統就寫不適用與理由" },
];

/** docText 為 undefined 代表文件不存在。 */
export function checkSystemLayer(docText: string | undefined): string[] {
  const text = docText ?? "";
  const sections = parseSections(text);
  return SYSTEM_LAYER_SECTIONS.flatMap((s) => {
    const sec = sections.find((x) => headingMatches(x.key, s.label));
    if (!sec) return [`缺少系統層「## ${s.label}」（${s.hint}）`];
    const body = text.slice(sec.start, sec.end).split(/\r\n|\r|\n/).slice(1).join("\n");
    if (meaningful(body) === "") return [`系統層「${s.label}」沒有內容（${s.hint}）`];
    if (isBareNone(body)) return [`系統層「${s.label}」只寫了「${body.trim()}」：不適用要寫理由`];
    return [];
  });
}
