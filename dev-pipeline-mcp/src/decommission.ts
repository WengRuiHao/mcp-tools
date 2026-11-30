// 模組下線影響清單（批次 1M）：由機器列出下線某模組會牽動誰；仍有依賴方、介面使用者、進行中功能或待處理請求就不能下線。純函式，不讀檔案。
import type { CrossRequest } from "./cross-module-requests.js";
import type { ModuleEntry } from "./module-map.js";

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
