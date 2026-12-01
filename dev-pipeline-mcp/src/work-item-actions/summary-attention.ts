import { RELEASE_FILE, parseReleases } from "../release-register.js";
import { readProjectDoc } from "../project-docs-store.js";
import { unfinishedDependencies } from "../work-item-modules.js";
import { capacityWarningsField } from "./capacity-warnings.js";
import { moduleCompletionHints } from "./module-map-checks.js";
import { legacyExceptionWarningsField, releaseWarningsField } from "./release-record.js";

export interface AttentionInput {
  projectDir: string | null | undefined;
  workItemId: string;
  highRisk: boolean;
  stackdumpCount: number;
  dependsOn?: readonly string[] | undefined;
  modules?: readonly string[] | undefined;
}

/** 交付摘要「需要你處理」區的項目：本功能的放行紀錄、逾期的放行／歷史例外／容量假設（高風險）、依賴未完成、可標為已完成的模組、殘留 stackdump。各項取得失敗就略過，沒有待處理回空陣列。 */
export async function attentionItems(i: AttentionInput, now: Date = new Date()): Promise<string[]> {
  const items: string[] = [];
  const projectDir = i.projectDir ?? null;
  if (projectDir) {
    const doc = await readProjectDoc(projectDir, RELEASE_FILE).catch(() => null);
    for (const r of doc && doc.exists ? parseReleases(doc.content).filter((x) => x.workItemId === i.workItemId) : []) {
      items.push(`本功能在依賴未完成時經使用者放行（${r.reason}）；預計補齊日期 ${r.due ?? "未登記"}，補齊後請更新 ${RELEASE_FILE}`);
    }
    items.push(...((await releaseWarningsField(projectDir, now)).releaseWarnings ?? []).filter((w) => !w.startsWith(i.workItemId)));
    items.push(...((await legacyExceptionWarningsField(projectDir, now)).legacyExceptionWarnings ?? []));
    items.push(...((await capacityWarningsField(projectDir, i.highRisk, now)).capacityWarnings ?? []));
    items.push(...(await moduleCompletionHints(projectDir, i.workItemId, i.modules ? [...i.modules] : undefined, i.highRisk === true).catch(() => [])));
  }
  if (i.dependsOn?.length) {
    for (const d of await unfinishedDependencies({ depends_on: [...i.dependsOn] })) items.push(`依賴的工作項目 ${d.workItemId}${d.title ? `（${d.title}）` : ""}還沒通過最終驗收`);
  }
  if (i.stackdumpCount > 0) items.push(`殘留 ${i.stackdumpCount} 個 stackdump 檔（見第六節），不是交付物，請確認後清除`);
  return items;
}
