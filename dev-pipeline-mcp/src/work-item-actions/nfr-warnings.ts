import { readFile } from "node:fs/promises";
import path from "node:path";
import { NFR_PENDING, pendingNfrItems } from "../workflow/nfr-items.js";
import { loadNfrConfig } from "./nfr-load.js";

/** 高風險 SA 交件警告：目標寫「待客戶確認」的項目，sa-notes.md 的待確認問題沒有提到它的名稱就提醒（只警告）。讀不到檔案回空陣列。 */
export async function nfrPendingWarnings(dir: string, projectDir: string | null | undefined): Promise<string[]> {
  const sa = await readFile(path.join(dir, "01-sa.md"), "utf-8").catch(() => undefined);
  if (sa === undefined) return [];
  const notes = await readFile(path.join(dir, "sa-notes.md"), "utf-8").catch(() => "");
  const pending = pendingNfrItems(sa, (await loadNfrConfig(projectDir)).items);
  return pending.filter((n) => !notes.includes(n)).map((n) => `非功能需求「${n}」寫了${NFR_PENDING}，但 sa-notes.md 的待確認問題沒有提到它；請列進去，SA 確認前才會請使用者回答`);
}
