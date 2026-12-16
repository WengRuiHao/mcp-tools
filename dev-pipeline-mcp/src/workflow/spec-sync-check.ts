// 規格同步提醒（只警告、不擋交件）：SD 每支 API 要有請求／回應範例；SA 截圖不可比 mockup 舊。純函式，檔案讀取在 work-item-actions/spec-sync-warnings.ts。
import { listHeadings } from "./sa-image-check.js";
import { parseSdApis } from "./sd-api-parse.js";

/** 每支 API 必備的範例小節（#### 標題含這些字）。 */
export const REQUIRED_EXAMPLES: readonly string[] = ["請求範例", "成功回應範例", "失敗回應範例"];

const noSpace = (s: string): string => s.replace(/\s+/g, "");

/** SD 的每支 API 缺哪些範例小節；沒有 API 說明章節回空陣列。 */
export function sdExampleWarnings(sdText: string): string[] {
  const apis = parseSdApis(sdText);
  if (!apis || apis.length === 0) return [];
  const heads = listHeadings(sdText);
  const out: string[] = [];
  apis.forEach((api, i) => {
    const end = apis[i + 1]?.line ?? heads.find((h) => h.level <= 2 && h.line > api.line)?.line ?? Number.POSITIVE_INFINITY;
    const titles = heads.filter((h) => h.level === 4 && h.line > api.line && h.line < end).map((h) => noSpace(h.title));
    const missing = REQUIRED_EXAMPLES.filter((name) => !titles.some((t) => t.includes(name)));
    if (missing.length > 0) out.push(`SD 的 API「${api.title}」缺少「${missing.join("」「")}」小節（只警告）：每支 API 的 OUTPUT 之後要有請求範例、成功回應範例與最典型的失敗回應範例，欄位從 Controller 與 DTO 讀出，金鑰與 token 遮蔽`);
  });
  return out;
}

/** 比 mockup 最新修改時間還舊的截圖檔名（mtime 單位 ms）。 */
export function staleImageNames(images: readonly { name: string; mtimeMs: number }[], mockupNewestMs: number): string[] {
  return images.filter((i) => i.mtimeMs < mockupNewestMs).map((i) => i.name);
}

/** 截圖比 mockup 舊的提醒文字；沒有過期截圖回空陣列。 */
export function staleSaImageWarnings(stale: readonly string[], mockupNewestName: string): string[] {
  if (stale.length === 0) return [];
  const shown = stale.slice(0, 5).join("、") + (stale.length > 5 ? `…等 ${stale.length} 張` : "");
  return [`SA 截圖可能過期（只警告）：${shown} 的修改時間早於 sa-mockup/${mockupNewestName}；mockup 或 SA 畫面有改的話，受影響的截圖要重截（01-sa.docx 由系統交件時重轉）`];
}
