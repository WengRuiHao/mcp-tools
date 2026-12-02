// 模組下線影響清單（批次 1M）：由機器列出下線某模組會牽動誰；仍有依賴方、介面使用者、進行中功能或待處理請求就不能下線。純函式，不讀檔案。
import type { CrossRequest } from "./cross-module-requests.js";
import type { ModuleEntry } from "./module-map.js";
import { extractSection } from "./workflow/reuse-record-check.js";

export interface DecommissionContext {
  /** 同專案、尚未完成、宣告了這個模組的其他工作項目。 */
  activeWorkItems: ReadonlyArray<{ workItemId: string; title: string }>;
  requests: readonly CrossRequest[];
}

export interface DecommissionImpact {
  module: string;
  exists: boolean;
  dependents: string[];
  interfaceUsers: Array<{ iface: string; users: string[] }>;
  tables: string[];
  blockers: string[];
  notes: string[];
  canDecommission: boolean;
}

export function decommissionImpact(mods: readonly ModuleEntry[], name: string, ctx: DecommissionContext): DecommissionImpact {
  const target = mods.find((m) => m.name === name);
  if (!target) return { module: name, exists: false, dependents: [], interfaceUsers: [], tables: [], blockers: [`模組「${name}」不在模組地圖，無從判斷影響`], notes: [], canDecommission: false };
  const dependents = mods.filter((m) => m.name !== name && m.dependsOn.includes(name)).map((m) => m.name);
  const interfaceUsers = target.interfaces.map((i) => ({ iface: i.name, users: i.users.filter((u) => u !== name) })).filter((i) => i.users.length > 0);
  const openRequests = ctx.requests.filter((r) => r.module === name && (r.status === "待受理" || r.status === "已受理"));
  const blockers = [
    ...dependents.map((d) => `模組「${d}」依賴它，要先移除依賴`),
    ...interfaceUsers.map((i) => `介面「${i.iface}」仍有使用者：${i.users.join("、")}`),
    ...ctx.activeWorkItems.map((w) => `進行中的功能 ${w.workItemId}${w.title ? `（${w.title}）` : ""} 還在動這個模組`),
    ...openRequests.map((r) => `跨模組請求 ${r.workItemId}（${r.status}）還指向它：${r.content}`),
  ];
  const notes = target.tables.length > 0 ? [`擁有的資料表（${target.tables.join("、")}）要先移交給其他模組或封存，確認後才能刪除`] : [];
  return { module: name, exists: true, dependents, interfaceUsers, tables: target.tables, blockers, notes, canDecommission: blockers.length === 0 };
}

const MODULE_HEADING_PREFIX = "模組：";

/**
 * 把模組地圖裡指定模組的「狀態」改成「已下線」（沒有狀態行就補在模組段落的末端）；其他行逐字不動，換行風格不變。
 * 找不到模組回 null。
 */
export function markModuleDecommissioned(mapText: string, name: string): string | null {
  const crlf = mapText.includes("\r\n");
  const lines = mapText.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => /^##\s+/.test(l) && l.replace(/^##\s+/, "").trim() === `${MODULE_HEADING_PREFIX}${name}`);
  if (start < 0) return null;
  let end = lines.findIndex((l, i) => i > start && /^##\s+/.test(l));
  if (end < 0) end = lines.length;
  const statusAt = lines.findIndex((l, i) => i > start && i < end && /^\s*[-*+]\s*狀態\s*[:：]/.test(l));
  if (statusAt >= 0) lines[statusAt] = "- 狀態：已下線";
  else {
    let insertAt = end;
    while (insertAt > start + 1 && lines[insertAt - 1].trim() === "") insertAt -= 1;
    lines.splice(insertAt, 0, "- 狀態：已下線");
  }
  const out = lines.join("\n");
  return crlf ? out.replace(/\n/g, "\r\n") : out;
}

export const DECOMMISSION_SCOPE_SECTION = "下線範圍與理由";
export const DECOMMISSION_DATA_SECTION = "資料處理";
const MIN_SCOPE_CHARS = 8;

/**
 * 下線類型工作項目的 SA 檢查：「## 下線範圍與理由」要有內容；「## 資料處理」二選一——「移交給 <模組>」或「封存後刪除」（不接受留著不管），
 * 封存後刪除屬不可逆，必須寫明備份方式（內容出現「備份」）。只檢查有寫、選項明確；移交對象是否合理由使用者與負責人判斷。
 */
export function checkSaDecommission(saText: string): string[] {
  const out: string[] = [];
  const scope = extractSection(saText, DECOMMISSION_SCOPE_SECTION);
  if (scope === null) out.push(`缺少「## ${DECOMMISSION_SCOPE_SECTION}」章節（下線的範圍、為什麼要下線）`);
  else if (scope.replace(/\s/g, "").length < MIN_SCOPE_CHARS) out.push(`「${DECOMMISSION_SCOPE_SECTION}」內容太少：寫清楚範圍與理由（至少 ${MIN_SCOPE_CHARS} 字）`);
  const data = extractSection(saText, DECOMMISSION_DATA_SECTION);
  if (data === null) {
    out.push(`缺少「## ${DECOMMISSION_DATA_SECTION}」章節（二選一：「移交給 <模組>」或「封存後刪除」並寫備份方式；不接受留著不管）`);
    return out;
  }
  const handover = /移交給\s*\S+/.test(data);
  const archive = data.includes("封存後刪除");
  if (!handover && !archive) out.push(`「${DECOMMISSION_DATA_SECTION}」要二選一：「移交給 <模組>」或「封存後刪除」（不接受留著不管）`);
  else if (archive && !data.includes("備份")) out.push(`「${DECOMMISSION_DATA_SECTION}」選了封存後刪除（不可逆）：要寫明備份方式（內容要有「備份」）`);
  return out;
}
