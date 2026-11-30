import { NFR_PENDING, NFR_SOURCES, type NfrItem } from "../workflow/nfr-items.js";

/** 高風險 SA 的「非功能需求」說明段落：項目名稱依專案設定（nfrItems），只列名稱不列問法，所以項目數設到上限也不會讓段落失控（上限由測試鎖定）。 */
export function nfrPromptSection(items: readonly NfrItem[]): string {
  return [
    "## 高風險需求：非功能需求",
    `01-sa.md 要有「## 非功能需求」章節（用客戶看得懂的話），一張表「| 項目 | 目標 | 依據 |」，每個項目一列：${items.map((i) => i.name).join("、")}。`,
    `- 目標寫數字加單位（例如「尖峰 200 人同時使用」）；還沒有答案寫「${NFR_PENDING}」並同步列進 sa-notes.md 的待確認問題；不適用寫「不適用：理由」。`,
    `- 依據寫「${NFR_SOURCES.join("」「")}」其中之一。數字不確定就問使用者，不要編。`,
    ...(items.some((i) => i.qualitative) ? [`- 定性項目（${items.filter((i) => i.qualitative).map((i) => i.name).join("、")}）可以用文字寫確定的容忍程度，不必有數字。`] : []),
  ].join("\n");
}
