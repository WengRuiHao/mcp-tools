// 變更需求模式（status.based_on）的輸出面：角色說明段落、get 的承接摘要與差異、最終驗收後標記來源已被取代。
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { resolveTicketDir, updateStatus, type TicketStatus } from "../pipeline-store.js";
import { INHERITED_DB_SQL, INHERITED_SA_NOTES, mockupHash, trackedFileHashes } from "./based-on.js";

const ROLE_FOCUS: Readonly<Record<string, string>> = {
  "mockup-designer": "sa-mockup/ 已是承接來的畫面，只改受新需求影響的頁面與狀態，其餘原樣保留。",
  "sa-analyst": "01-sa.md 與 sa-images/ 已是承接來的內容，只增修受新需求影響的章節與畫面；版本管控歷程只在最後新增一列（新版次大於上一列），原有列不動。",
  "db-designer": `TableSchema/ 已是承接來的累積文件，來源建表腳本在 ${INHERITED_DB_SQL}（唯讀參考，裡面的資料表視為既有資料表）；02-db.sql 只寫本次異動（新建表、ALTER），沒有異動就只寫註解；有改動的文件在版本管控歷程新增一列，沒動到的文件原樣保留。`,
  "sd-analyst": "03-sd.md、flow.mmd 已是承接來的內容，只增修受新需求影響的 API 與流程；版本管控歷程只在最後新增一列，原有列不動。",
};

/** 承接案附在角色說明後面的段落；非承接案或不適用的角色回 null。 */
export function basedOnPromptSection(roleId: string, status: Pick<TicketStatus, "based_on">): string | null {
  const based = status.based_on;
  const focus = ROLE_FOCUS[roleId];
  if (!based || !focus) return null;
  return [
    `## 承接案：在 ${based.id}（承接時版次 ${based.version || "未知"}）的文件上增修`,
    "",
    `這個工作項目承接既有功能，起點文件已複製進工作項目目錄。${focus}`,
    `- 先讀承接來的文件${roleId === "sa-analyst" ? `與 ${INHERITED_SA_NOTES}（來源的決定記錄，唯讀參考）` : ""}，只增修受新需求影響之處，未受影響的內容不要重寫、不要改措辭。`,
    "- 共通規則（權限、設定、提示訊息措辭、欄位名稱）只在一處維護，新需求要與既有措辭一致。",
    "- 新需求與既有決定衝突時，停下來問使用者，不自行裁決。",
    "- 版本管控歷程：承接來的列原樣保留，只新增一列；修訂說明一句話，不寫流程用語。",
  ].join("\n");
}

/** 審查員說明書的承接案段落：以差異為審查重心，並判斷是否破壞來源已通過的內容。非承接案回 null。 */
export function basedOnReviewerSection(status: Pick<TicketStatus, "based_on">): string | null {
  const based = status.based_on;
  if (!based) return null;
  return [
    `## 承接案審查：在 ${based.id}（承接時版次 ${based.version || "未知"}）的文件上增修`,
    "",
    "這個工作項目承接既有功能，起點文件是從來源複製來的。",
    "- 審查重心是「本次相對於來源的差異」：用 work_item get 回傳的 basedOn.changeSummary（SA／SD 章節的新增、刪除、修改）逐項檢查，不要把承接來的大量舊內容重審一遍。",
    "- 確認未列在差異內的章節沒有被改動，被改動處與來源已確認的決定（見承接來的 sa-notes.inherited.md）不矛盾。",
    "- 判斷這次增修是否破壞來源已通過的內容或既有行為；有就在審查申報的 breaksExisting 標 true 並說明哪裡。",
    "- 版本管控歷程要保留承接來的列、只新增一列；承接來的畫面若 basedOn.mockupChanged 為 true，確認 mockup 的改動與需求相符。",
  ].join("\n");
}

type Section = { title: string; body: string };

function splitSections(text: string): Section[] {
  const out: Section[] = [];
  let cur: Section | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (/^#{2,3}\s+\S/.test(line)) {
      cur = { title: line.replace(/^#+\s+/, "").trim(), body: "" };
      out.push(cur);
    } else if (cur) cur.body += `${line}\n`;
  }
  return out;
}

const digest = (s: string): string => createHash("sha256").update(s.trim()).digest("hex");

/** 章節層級差異（「## 」「### 」標題）：新增、刪除、內容有改的章節標題。同名標題以出現順序配對。 */
export function diffSections(before: string, after: string): { added: string[]; removed: string[]; modified: string[] } {
  const key = (s: Section[]): Map<string, string> => {
    const seen = new Map<string, number>();
    return new Map(s.map((x) => {
      const n = (seen.get(x.title) ?? 0) + 1;
      seen.set(x.title, n);
      return [n === 1 ? x.title : `${x.title}（第 ${n} 個）`, digest(x.body)];
    }));
  };
  const a = key(splitSections(before));
  const b = key(splitSections(after));
  return {
    added: [...b.keys()].filter((k) => !a.has(k)),
    removed: [...a.keys()].filter((k) => !b.has(k)),
    modified: [...b.keys()].filter((k) => a.has(k) && a.get(k) !== b.get(k)),
  };
}

const countLines = (text: string): Map<string, number> => {
  const m = new Map<string, number>();
  for (const l of text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
};

/** 兩段文字的行層級差異筆數（忽略空行與前後空白；同一行出現次數不同也算）。 */
export function lineDelta(before: string, after: string): { addedLines: number; removedLines: number } {
  const a = countLines(before);
  const b = countLines(after);
  let addedLines = 0;
  let removedLines = 0;
  for (const [l, n] of b) addedLines += Math.max(0, n - (a.get(l) ?? 0));
  for (const [l, n] of a) removedLines += Math.max(0, n - (b.get(l) ?? 0));
  return { addedLines, removedLines };
}

/** 內容有改的章節，附上各章節新增／刪除的行數（章節標題的配對規則同 diffSections）。 */
export function modifiedSectionDetail(before: string, after: string): Array<{ title: string; addedLines: number; removedLines: number }> {
  const bodies = (text: string): Map<string, string> => {
    const seen = new Map<string, number>();
    return new Map(splitSections(text).map((x) => {
      const n = (seen.get(x.title) ?? 0) + 1;
      seen.set(x.title, n);
      return [n === 1 ? x.title : `${x.title}（第 ${n} 個）`, x.body];
    }));
  };
  const a = bodies(before);
  const b = bodies(after);
  return diffSections(before, after).modified.map((title) => ({ title, ...lineDelta(a.get(title) ?? "", b.get(title) ?? "") }));
}

/** SA 內文沒引用到的 sa-images/ 檔案（承接來的舊圖新版不再用時會出現在這裡）。 */
async function unreferencedImages(dir: string): Promise<string[]> {
  const text = await readFile(path.join(dir, "01-sa.md"), "utf-8").catch(() => "");
  const used = new Set([...text.matchAll(/\]\(sa-images\/([^)\s]+)\)/g)].map((m) => decodeURIComponent(m[1] ?? "")));
  const names = await readdir(path.join(dir, "sa-images")).catch(() => [] as string[]);
  return names.filter((n) => !used.has(n)).sort();
}

const readText = (p: string): Promise<string | null> => readFile(p, "utf-8").catch(() => null);

/** get 的承接摘要：來源與版次、被取代提示、mockup 相較來源有無變更、SA／SD 章節差異。非承接案且未被取代回空物件。 */
export async function basedOnFields(dir: string, status: TicketStatus): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  if (status.superseded_by) out.supersededBy = status.superseded_by;
  const based = status.based_on;
  if (!based) return out;
  let changeSummary: Record<string, unknown> | undefined;
  try {
    const sourceDir = await resolveTicketDir(based.id);
    const parts = await Promise.all(["01-sa.md", "03-sd.md"].map(async (f) => [f, await readText(path.join(sourceDir, f)), await readText(path.join(dir, f))] as const));
    changeSummary = Object.fromEntries(parts.filter(([, before, after]) => before !== null && after !== null).map(([f, before, after]) => [f, { ...diffSections(before as string, after as string), modifiedDetail: modifiedSectionDetail(before as string, after as string) }]));
  } catch {
    changeSummary = undefined;
  }
  const recorded = based.file_hashes ?? {};
  const current = await trackedFileHashes(dir, Object.keys(recorded));
  const unchangedFromSource = Object.keys(recorded).filter((f) => current[f] === recorded[f]).sort();
  const strayImages = await unreferencedImages(dir);
  out.basedOn = {
    id: based.id,
    version: based.version,
    copiedAt: based.copied_at,
    mockupChanged: (await mockupHash(dir)) !== based.mockup_hash,
    ...(Object.keys(recorded).length > 0 ? { unchangedFromSource } : {}),
    ...(strayImages.length > 0 ? { unreferencedImages: strayImages } : {}),
    ...(changeSummary ? { changeSummary } : {}),
  };
  return out;
}

/** 最終驗收通過時，把承接來源標為已被本項目取代（只在這一刻改動來源）。失敗不影響驗收，回傳警告。 */
export async function markSupersededAfterAcceptance(updated: TicketStatus, newId: string, gateId: string, decision: string): Promise<{ supersededSource?: string; supersedeWarning?: string }> {
  if (gateId !== "final-acceptance" || decision !== "confirmed" || !updated.based_on) return {};
  const sourceId = updated.based_on.id;
  try {
    await updateStatus(sourceId, (s) => ({ ...s, superseded_by: newId }));
    return { supersededSource: sourceId };
  } catch (e) {
    return { supersedeWarning: `最終驗收已通過，但標記來源 ${sourceId} 為已取代失敗：${e instanceof Error ? e.message : String(e)}；請手動確認。` };
  }
}
