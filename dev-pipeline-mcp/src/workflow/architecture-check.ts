// 高風險需求的 architecture.md 內容檢查（批次 1b-a）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 只檢查章節齊全、有內容、架構來源合法、取捨表有資料列；決策好不好由使用者與審查員判斷。
import { extractSection } from "./reuse-record-check.js";
import { parseTable } from "./md-table.js";

export type ArchitectureMode = "pre" | "post";
export type ArchitectureSource = "new" | "reuse";

const SOURCE_SECTION = "架構來源";

/** 全新決策要有的章節：顯示名稱、標題前綴（標題以此開頭即可，編號前綴忽略）。 */
const DECISION_SECTIONS: ReadonlyArray<{ label: string; prefix: string }> = [
  { label: "資料庫", prefix: "資料庫" },
  { label: "MQ 與傳遞語意", prefix: "MQ" },
  { label: "快取與一致性", prefix: "快取" },
  { label: "分區與鎖", prefix: "分區" },
  { label: "語言與框架衝突檢查", prefix: "語言與框架" },
];
const TRADEOFF = { label: "取捨表", prefix: "取捨" };

/** 章節內容（extractSection 已不含標題行）；沒有該章節回 null。 */
function bodyOf(text: string, prefix: string): string | null {
  const sec = extractSection(text, prefix);
  return sec;
}

export const meaningful = (body: string): string => body.replace(/[`*_>\-\s]/g, "");

/** 只有「無」「不適用」「N/A」這類沒有理由的內容。 */
export const isBareNone = (body: string): boolean => /^(無|无|不適用|不适用|none|n\/a|na|略|待補|tbd|todo)[。.：:]?$/i.test(meaningful(body));

export function architectureSource(text: string): ArchitectureSource | undefined {
  const body = bodyOf(text, SOURCE_SECTION);
  if (body === null) return undefined;
  if (body.includes("沿用現有")) return "reuse";
  if (body.includes("全新決策")) return "new";
  return undefined;
}

/** pre＝全新系統（SA 之前的決策者）；post＝既有系統（SA 之後的符合性檢查者）。 */
export function checkArchitecture(text: string, mode: ArchitectureMode): string[] {
  const source = architectureSource(text);
  if (bodyOf(text, SOURCE_SECTION) === null) return [`缺少「## ${SOURCE_SECTION}」章節：寫「全新決策」或「沿用現有，無需新增」`];
  if (source === undefined) return [`「${SOURCE_SECTION}」要寫明是「全新決策」還是「沿用現有」`];
  if (source === "reuse") return mode === "pre" ? [`全新系統沒有現有架構可以沿用，「${SOURCE_SECTION}」要寫「全新決策」並完成各章節`] : [];
  const out: string[] = [];
  for (const s of DECISION_SECTIONS) {
    const body = bodyOf(text, s.prefix);
    if (body === null) out.push(`缺少「## ${s.label}」章節（全新決策必須寫）`);
    else if (meaningful(body) === "") out.push(`「${s.label}」沒有內容`);
    else if (isBareNone(body)) out.push(`「${s.label}」只寫了「${body.trim()}」：不用就要寫理由（例如「不用 MQ，理由：尖峰 50 TPS 同步即可」）`);
  }
  const trade = bodyOf(text, TRADEOFF.prefix);
  if (trade === null) out.push(`缺少「## ${TRADEOFF.label}」章節（被否決的方案、理由、重新評估條件）`);
  else out.push(...tradeoffProblems(trade));
  return out;
}

function tradeoffProblems(body: string): string[] {
  const table = parseTable(body);
  if (table === null) return [`「${TRADEOFF.label}」必須是 markdown 表格，欄位：被否決方案｜理由｜重新評估條件`];
  if (table.rows.length === 0) return [`「${TRADEOFF.label}」沒有任何資料列（至少寫一個被否決的方案）`];
  return table.rows.flatMap((r, i) => {
    const where = `「${TRADEOFF.label}」第 ${i + 1} 列`;
    if (r.length < 3) return [`${where}欄位不足（要有 被否決方案｜理由｜重新評估條件）`];
    const out: string[] = [];
    if (!r[0]?.replace(/[`*_]/g, "").trim()) out.push(`${where}被否決方案空白`);
    if (!r[1]?.replace(/[`*_]/g, "").trim()) out.push(`${where}理由空白`);
    if (!r[2]?.replace(/[`*_]/g, "").trim()) out.push(`${where}重新評估條件空白`);
    return out;
  });
}
