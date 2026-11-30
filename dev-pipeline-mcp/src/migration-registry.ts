// 遷移腳本編號登記表（專案層 migration-registry.json，批次 1P 殘留）：資料庫結構異動的腳本編號由這份登記表發放，按資料擁有者模組分流，多人同時改不會撞號。純函式，不讀檔案。
export const MIGRATION_FILE = "migration-registry.json";

export interface MigrationEntry {
  number: number;
  workItemId: string;
  note: string;
  at: string;
}

export interface MigrationRegistry {
  version: 1;
  modules: Record<string, MigrationEntry[]>;
}

const bad = (why: string): Error => new Error(`${MIGRATION_FILE} 內容不合法（${why}）；請先修正或還原歷史版本，不會自動覆蓋`);

/** 沒有檔案（undefined）＝空登記表；不是合法的登記表格式就丟錯，避免悄悄覆蓋掉人寫的內容。 */
export function parseRegistry(text: string | undefined): MigrationRegistry {
  if (text === undefined || text.trim() === "") return { version: 1, modules: {} };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw bad("不是 JSON");
  }
  const obj = raw as { version?: unknown; modules?: unknown };
  if (typeof raw !== "object" || raw === null || obj.version !== 1 || typeof obj.modules !== "object" || obj.modules === null) throw bad("缺 version=1 或 modules");
  const modules: Record<string, MigrationEntry[]> = {};
  for (const [name, list] of Object.entries(obj.modules as Record<string, unknown>)) {
    if (!Array.isArray(list)) throw bad(`模組「${name}」不是陣列`);
    modules[name] = list.map((e) => {
      const x = e as Partial<MigrationEntry>;
      if (!Number.isInteger(x.number) || typeof x.workItemId !== "string" || typeof x.note !== "string" || typeof x.at !== "string") throw bad(`模組「${name}」有欄位不對的項目`);
      return { number: x.number as number, workItemId: x.workItemId, note: x.note, at: x.at };
    });
  }
  return { version: 1, modules };
}

export const serializeRegistry = (r: MigrationRegistry): string => `${JSON.stringify(r, null, 2)}\n`;

export const scriptId = (module: string, number: number): string => `${module}-${String(number).padStart(3, "0")}`;

/** 發號：同一工作項目、同模組、同說明已發過就回原本的項目（reused）；否則取該模組最大編號加 1。回傳新的登記表，不改動輸入。 */
export function allocateMigration(registry: MigrationRegistry, req: { module: string; workItemId: string; note: string; at: string }): { registry: MigrationRegistry; entry: MigrationEntry; reused: boolean } {
  const list = registry.modules[req.module] ?? [];
  const existing = list.find((e) => e.workItemId === req.workItemId && e.note === req.note);
  if (existing) return { registry, entry: existing, reused: true };
  const entry: MigrationEntry = { number: list.reduce((max, e) => Math.max(max, e.number), 0) + 1, workItemId: req.workItemId, note: req.note, at: req.at };
  return { registry: { ...registry, modules: { ...registry.modules, [req.module]: [...list, entry] } }, entry, reused: false };
}
