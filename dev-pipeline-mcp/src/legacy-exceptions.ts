// 歷史例外清單（專案層文件 legacy-exceptions.md，批次 1M）：既有系統裡多個模組直接寫同一張表之類的舊做法，登記後不判違規，但要有預計補齊日期。
// 格式與容量假設清單相同：每行「- 例外內容｜到期日：YYYY-MM-DD」，逾期只提醒、不擋。純文字，不讀檔案。
import { overdueCapacityAssumptions, parseCapacityAssumptions } from "./capacity-assumptions.js";

export const LEGACY_EXCEPTIONS_FILE = "legacy-exceptions.md";

/** 寫入時警告：缺到期日、日期格式不對。 */
export function legacyExceptionProblems(text: string): string[] {
  return parseCapacityAssumptions(text).flatMap((a) => {
    if (a.rawDate !== undefined) return [`歷史例外「${a.text}」的到期日「${a.rawDate}」格式不對，要寫 YYYY-MM-DD`];
    if (a.date === undefined) return [`歷史例外「${a.text}」沒有到期日（寫「- ${a.text}｜到期日：YYYY-MM-DD」）`];
    return [];
  });
}

/** 到期日早於 today（YYYY-MM-DD）的例外提醒；當天不算逾期。 */
export function overdueLegacyExceptions(text: string, today: string): string[] {
  return overdueCapacityAssumptions(parseCapacityAssumptions(text), today).map((a) => `歷史例外「${a.text}」已逾期（到期日 ${a.date}）；請補齊或更新 ${LEGACY_EXCEPTIONS_FILE}`);
}

const CONFIRMED_DECISIONS: readonly string[] = ["confirmed", "passed"];

/**
 * 「新功能不得新增例外」的機械檢查：歷史例外只記錄既有系統裡已經存在的舊做法，所以只有既有系統（brownfield）的工作項目、
 * 且在 SA 確認之前（還在盤點現況與分析階段）才能新增；全新系統，或 SA 已確認（設計鎖定、新做法已定案）之後新增，一律拒絕。
 * 回傳拒絕訊息；沒有新增、或允許新增回 null。只看新增的條目，修改既有條目的到期日、刪除條目不受影響。
 */
export function legacyExceptionAdditionProblem(before: string, after: string, status: { baseline?: string | null; work_item_progress?: { gates?: Record<string, { decision?: string } | undefined> } | undefined }): string | null {
  const known = new Set(parseCapacityAssumptions(before).map((a) => a.text));
  const added = parseCapacityAssumptions(after).filter((a) => !known.has(a.text)).map((a) => a.text);
  if (added.length === 0) return null;
  const list = added.map((t) => `「${t}」`).join("、");
  if (status.baseline !== "brownfield") return `${LEGACY_EXCEPTIONS_FILE} 只登記既有系統已存在的舊做法，全新系統的工作項目不得新增歷史例外（新增了 ${list}）；新做法要照規則設計，不能靠例外繞過`;
  const saDecision = status.work_item_progress?.gates?.["sa-confirm"]?.decision;
  if (saDecision !== undefined && CONFIRMED_DECISIONS.includes(saDecision)) return `這個工作項目的 SA 已確認、設計已鎖定，不得再新增歷史例外（新增了 ${list}）；歷史例外只能在盤點現況與分析階段（SA 確認前）登記既有的舊做法，新功能不得新增例外`;
  return null;
}
