// 變更需求模式：work_item create 帶 basedOn 時，把來源工作項目「最新定稿」的規格文件複製進新目錄當起點。
// 只複製規格文件（SA／SD／DB／mockup／截圖／流程圖）；過程紀錄（impl／verify／test／evidence／status／索引）不複製。
// 02-db.sql 與 02-db.md 只當唯讀參考（改名 *.inherited.*），新的 02-db.sql 只寫本次異動；來源 sa-notes.md 同理。
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { readStatus, resolveTicketDir, type BasedOnRecord, type TicketStatus } from "../pipeline-store.js";
import { WORK_ITEMS_DIR } from "../work-item-store.js";
import { countVersionRows } from "../workflow/version-row-check.js";
import { latestVersion } from "../workflow/version-history-check.js";
import { WorkItemActionError, errorMessage } from "./common.js";

export const INHERITED_DB_SQL = "02-db.inherited.sql";
export const INHERITED_DB_MD = "02-db.inherited.md";
export const INHERITED_SA_NOTES = "sa-notes.inherited.md";
const FINAL_ACCEPTANCE_GATE = "final-acceptance";

/** 原樣複製的檔案（來源相對路徑 → 新目錄相對路徑）。 */
const COPY_FILES: ReadonlyArray<readonly [string, string]> = [
  ["01-sa.md", "01-sa.md"],
  ["03-sd.md", "03-sd.md"],
  ["flow.mmd", "flow.mmd"],
  ["flow.png", "flow.png"],
  ["02-db.sql", INHERITED_DB_SQL],
  ["02-db.md", INHERITED_DB_MD],
  ["sa-notes.md", INHERITED_SA_NOTES],
];
/** 整個資料夾複製（含子資料夾，例如 TableSchema/_src、TableSchema/er）。 */
const COPY_DIRS: readonly string[] = ["sa-images", "sa-mockup", "TableSchema"];

const isApproved = (s: Pick<TicketStatus, "work_item_progress">): boolean => {
  const d = s.work_item_progress?.gates?.[FINAL_ACCEPTANCE_GATE]?.decision;
  return d === "confirmed" || d === "passed";
};

async function exists(p: string): Promise<boolean> {
  return stat(p).then(() => true, () => false);
}

async function listFilesRecursive(root: string, rel = ""): Promise<string[]> {
  const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
  const out: string[] = [];
  for (const e of entries) {
    const child = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...(await listFilesRecursive(root, child)));
    else if (e.isFile()) out.push(child);
  }
  return out.sort();
}

/** 一組檔案（相對路徑，已排序）的內容雜湊；檔案不存在時略過。 */
export async function hashFiles(dir: string, files: readonly string[]): Promise<string> {
  const h = createHash("sha256");
  for (const f of [...files].sort()) {
    const buf = await readFile(path.join(dir, f)).catch(() => null);
    if (buf) h.update(`${f}\0`).update(createHash("sha256").update(buf).digest());
  }
  return h.digest("hex");
}

const sha256 = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");

/** 承接時記錄、get 比對用的主要文件：SA、SD、流程圖來源、TableSchema 文件。 */
export const isTrackedDoc = (rel: string): boolean => rel === "01-sa.md" || rel === "03-sd.md" || rel === "flow.mmd" || /^TableSchema\/[A-Za-z0-9_-]+\.md$/.test(rel);

/** 目前目錄內各主要文件的雜湊（不存在的略過）。 */
export async function trackedFileHashes(dir: string, rels: readonly string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const rel of rels.filter(isTrackedDoc)) {
    const buf = await readFile(path.join(dir, rel)).catch(() => null);
    if (buf) out[rel] = sha256(buf);
  }
  return out;
}

/** 目前 sa-mockup/ 的雜湊（承接時記一份，確認 mockup 時用來提示相較來源有無變更）。 */
export async function mockupHash(dir: string): Promise<string> {
  const files = await listFilesRecursive(dir, "sa-mockup");
  return hashFiles(dir, files);
}

/** 同專案底下所有工作項目的（編號、狀態）；讀不到狀態檔的略過。 */
async function scanWorkItems(projectDir: string): Promise<Array<{ id: string; status: TicketStatus }>> {
  const root = path.join(projectDir, WORK_ITEMS_DIR);
  const names = await readdir(root).catch(() => [] as string[]);
  const out: Array<{ id: string; status: TicketStatus }> = [];
  for (const name of names) {
    const id = name.split("_")[0] ?? "";
    if (!/^wi-\d{8}-\d{3}$/.test(id)) continue;
    try {
      out.push({ id, status: JSON.parse(await readFile(path.join(root, name, "status.json"), "utf-8")) as TicketStatus });
    } catch {
      // 狀態檔讀不了的略過
    }
  }
  return out;
}

export interface BasedOnSource {
  id: string;
  dir: string;
  status: TicketStatus;
  warnings: string[];
}

/** 驗證並載入承接來源：同專案、有 SA、沒放棄、沒被取代；已被別的項目承接過就要求改承接最新的，同時有進行中的承接者則擋下。 */
export async function resolveBasedOnSource(projectDir: string, rawId: string): Promise<BasedOnSource> {
  const id = rawId.trim();
  let status: TicketStatus;
  let dir: string;
  try {
    status = await readStatus(id);
    dir = await resolveTicketDir(id);
  } catch (e) {
    throw new WorkItemActionError(`basedOn 找不到工作項目「${id}」：${errorMessage(e)}`);
  }
  if (status.workflow_id !== "spec-first") throw new WorkItemActionError(`basedOn「${id}」不是規格先行工作項目，無法承接。`);
  if (!status.project_dir || path.resolve(status.project_dir).toLowerCase() !== path.resolve(projectDir).toLowerCase()) throw new WorkItemActionError(`basedOn「${id}」不屬於這個專案目錄，只能承接同專案的工作項目。`);
  if (status.abandoned) throw new WorkItemActionError(`basedOn「${id}」已放棄，不能承接。`);
  if (status.superseded_by) throw new WorkItemActionError(`basedOn「${id}」已被 ${status.superseded_by} 取代，請改承接最新的工作項目 ${status.superseded_by}。`);
  if (!(await exists(path.join(dir, "01-sa.md")))) throw new WorkItemActionError(`basedOn「${id}」還沒有 01-sa.md，沒有可承接的規格文件。`);
  const heirs = (await scanWorkItems(projectDir)).filter((x) => x.status.based_on?.id === id && !x.status.abandoned);
  const open = heirs.find((x) => !isApproved(x.status));
  if (open) throw new WorkItemActionError(`「${id}」已有進行中的承接案 ${open.id}（尚未最終驗收）：請先完成或放棄 ${open.id}，不要同時承接同一個來源。`);
  if (heirs.length > 0) throw new WorkItemActionError(`「${id}」已被 ${heirs.map((h) => h.id).join("、")} 承接並驗收，請改承接最新的那個。`);
  const warnings = isApproved(status) ? [] : [`來源「${id}」尚未最終驗收，承接的是未定稿的內容；來源後續再修改不會同步過來。`];
  return { id, dir, status, warnings };
}

/** 複製來源規格文件進新目錄，回傳要寫進狀態檔的承接紀錄。任何一步失敗都丟錯（呼叫端負責清掉新目錄）。 */
export async function copyFromSource(source: BasedOnSource, destDir: string): Promise<BasedOnRecord> {
  const copied: string[] = [];
  for (const [from, to] of COPY_FILES) {
    const src = path.join(source.dir, from);
    if (!(await exists(src))) continue;
    await cp(src, path.join(destDir, to));
    copied.push(to);
  }
  for (const d of COPY_DIRS) {
    const src = path.join(source.dir, d);
    if (!(await exists(src))) continue;
    await mkdir(path.join(destDir, d), { recursive: true });
    await cp(src, path.join(destDir, d), { recursive: true });
    copied.push(...(await listFilesRecursive(destDir, d)));
  }
  const read = (f: string): Promise<string> => readFile(path.join(destDir, f), "utf-8").catch(() => "");
  const [sa, sd] = [await read("01-sa.md"), await read("03-sd.md")];
  const docs: Record<string, number> = {};
  for (const f of copied.filter((x) => /^TableSchema\/[A-Za-z0-9_-]+\.md$/.test(x))) {
    const rows = countVersionRows(await read(f));
    if (rows !== null) docs[f] = rows;
  }
  const saRows = countVersionRows(sa);
  const sdRows = countVersionRows(sd);
  return {
    id: source.id,
    version: latestVersion(sa) ?? "",
    copied_at: new Date().toISOString(),
    source_hash: await hashFiles(destDir, copied),
    mockup_hash: await mockupHash(destDir),
    file_hashes: await trackedFileHashes(destDir, copied),
    inherited_rows: { ...(saRows !== null ? { sa: saRows } : {}), ...(sdRows !== null ? { sd: sdRows } : {}), ...(Object.keys(docs).length > 0 ? { docs } : {}) },
  };
}
