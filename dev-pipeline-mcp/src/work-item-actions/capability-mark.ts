import { readFile } from "node:fs/promises";
import path from "node:path";
import { SA_CAPABILITY_SECTION, markCapabilitiesDone, parseCapabilityRefs } from "../capability.js";
import { MODULE_MAP_FILE } from "../module-map.js";
import { readProjectDoc, writeProjectDoc } from "../project-docs-store.js";
import { isMultiModuleProject } from "../work-item-modules.js";
import { errorMessage } from "./common.js";

type MarkStatus = { project_dir?: string | null | undefined; modules?: string[] | undefined; high_risk?: boolean | undefined };

/**
 * 最終驗收通過後：SA「## 完成的能力」宣告的能力，在模組地圖自動標為已完成（模組所有能力都完成，且有「狀態」行時一併改成已完成）。
 * 沒適用多模組、沒宣告模組、沒寫這一節、沒有地圖都不處理；寫入失敗不影響驗收，改回 warning。
 */
export async function markCompletedCapabilities(dir: string, status: MarkStatus): Promise<{ capabilitiesMarked?: string[]; capabilityWarning?: string }> {
  if (!status.project_dir || !status.modules?.length) return {};
  try {
    if (!(await isMultiModuleProject(status.project_dir, status.high_risk === true))) return {};
    const refs = parseCapabilityRefs(await readFile(path.join(dir, "01-sa.md"), "utf-8").catch(() => ""), SA_CAPABILITY_SECTION);
    if (refs.length === 0) return {};
    const map = await readProjectDoc(status.project_dir, MODULE_MAP_FILE);
    if (!map.exists) return { capabilityWarning: `最終驗收已通過，但專案沒有模組地圖（${MODULE_MAP_FILE}），沒有標記已完成的能力` };
    const r = markCapabilitiesDone(map.content, refs.filter((x) => status.modules?.includes(x.module)));
    if (r.marked.length > 0) await writeProjectDoc(status.project_dir, MODULE_MAP_FILE, r.text, map.sha256 !== null ? { expectedSha256: map.sha256 } : {});
    const missing = r.missing.map((x) => `${x.module}.${x.capability}`);
    return {
      ...(r.marked.length > 0 ? { capabilitiesMarked: r.marked.map((x) => `${x.module}.${x.capability}`) } : {}),
      ...(missing.length > 0 ? { capabilityWarning: `最終驗收已通過，但模組地圖找不到這些能力，沒有標記：${missing.join("、")}` } : {}),
    };
  } catch (e) {
    return { capabilityWarning: `最終驗收已通過，但把宣告的能力標為已完成時失敗：${errorMessage(e)}；請手動在 ${MODULE_MAP_FILE} 把能力狀態改成「已完成」` };
  }
}
