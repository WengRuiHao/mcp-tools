import path from "node:path";
import { getRevisionUnitConfigFile } from "./config-store.js";
import { readJsonFile, updateJsonFile } from "./atomic-store.js";

/** 專案（以 projectDir 為單位）登記的修訂單位。value 可為空字串（使用者表示留空）；asked 固定為 true（登記就代表已詢問過）。 */
export interface RevisionUnitEntry {
  value: string;
  asked: boolean;
}

const normalizeKey = (projectDir: string): string => path.resolve(projectDir).toLowerCase();

/** 沒登記過回 null（尚未詢問，create 會要求先詢問）。 */
export async function resolveRevisionUnit(projectDir: string): Promise<RevisionUnitEntry | null> {
  const config = await readJsonFile<Record<string, RevisionUnitEntry>>(getRevisionUnitConfigFile(), {});
  return config[normalizeKey(projectDir)] ?? null;
}

/** 登記（覆寫）修訂單位；空字串合法，會前後去空白。 */
export async function registerRevisionUnit(projectDir: string, value: string): Promise<RevisionUnitEntry> {
  const entry: RevisionUnitEntry = { value: value.trim(), asked: true };
  await updateJsonFile<Record<string, RevisionUnitEntry>>(getRevisionUnitConfigFile(), {}, (config) => ({ ...config, [normalizeKey(projectDir)]: entry }));
  return entry;
}

/** 已詢問過才回修訂單位字串（可為空）；尚未登記回 null。 */
export async function registeredRevisionUnit(projectDir: string | null | undefined): Promise<string | null> {
  if (!projectDir) return null;
  const entry = await resolveRevisionUnit(projectDir).catch(() => null);
  return entry?.asked === true ? entry.value : null;
}
