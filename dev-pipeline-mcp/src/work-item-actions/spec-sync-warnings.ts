import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { sdExampleWarnings, staleImageNames, staleSaImageWarnings } from "../workflow/spec-sync-check.js";

const SA_IMAGES_DIR = "sa-images";
const MOCKUP_DIR = "sa-mockup";

/** SD 交件警告：API 缺請求／回應範例。沒有 SD 回空陣列。 */
export async function sdExampleWarningsFor(dir: string, sdFile: string): Promise<string[]> {
  const sd = await readFile(path.join(dir, sdFile), "utf-8").catch(() => undefined);
  return sd === undefined ? [] : sdExampleWarnings(sd);
}

async function filesWithMtime(root: string, filter: (name: string) => boolean): Promise<{ name: string; mtimeMs: number }[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const out: { name: string; mtimeMs: number }[] = [];
  for (const e of entries) {
    if (e.isDirectory() || !filter(e.name)) continue;
    const st = await stat(path.join(root, e.name)).catch(() => null);
    if (st) out.push({ name: e.name, mtimeMs: st.mtimeMs });
  }
  return out;
}

/** SA 交件警告：sa-images/ 有截圖比 sa-mockup/ 最新的 html 還舊。任一資料夾不存在或沒檔案回空陣列（其他檢查會回報）。 */
export async function staleSaImageWarningsFor(dir: string): Promise<string[]> {
  const [images, mockups] = await Promise.all([filesWithMtime(path.join(dir, SA_IMAGES_DIR), (n) => /\.png$/i.test(n)), filesWithMtime(path.join(dir, MOCKUP_DIR), (n) => /\.html?$/i.test(n) && !n.startsWith("_"))]);
  if (images.length === 0 || mockups.length === 0) return [];
  const newest = mockups.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a));
  return staleSaImageWarnings(staleImageNames(images, newest.mtimeMs), newest.name);
}
