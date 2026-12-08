// SD 新標準檢查（取代舊 C3「重用與共用設計」標題檢查）。格式以 docs/sasd-standard/SD-範本.md 為準。
// 純文字檢查，回傳違規逐項說明（空陣列＝合格）；帶 workItemDir 時另檢查「使用資料表」連結的 TableSchema 檔案存在；帶 projectDir 時再核對重用既有與對應 DB 欄位。
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { isPng } from "./er-docs-check.js";
import { headingMatches, stripHeadingNumber } from "./heading-match.js";
import { SD_INTERNAL_TERMS } from "./internal-files.js";
import { parseTable } from "./md-table.js";
import { extractSection } from "./reuse-record-check.js";
import { eachLine, IMAGE_RE, listHeadings } from "./sa-image-check.js";
import { META_SENTENCES, termRe } from "./sa-standard-check.js";
import { checkSdApis, parseSdApis, splitCommonMethods } from "./sd-api-parse.js";
import { checkInputDbColumns, checkReuseExistingRows } from "./sd-reuse-check.js";
import { TABLE_SCHEMA_DIR } from "./table-schema-check.js";
import { hasTableSection } from "./table-schema-doc.js";
import { checkVersionHistory } from "./version-history-check.js";
import { checkVersionRowRules, type VersionRowContext } from "./version-row-check.js";

export const SD_FILE_NAME = "03-sd.md";
export const SD_BASIC_ITEMS: readonly string[] = ["程式代號", "程式名稱", "使用技術", "系統分析者", "上層程式名稱", "程式設計者", "程式類別", "審查者"];
/** 共用回應與錯誤碼的舊六欄表頭（向下相容，仍視為合格；新寫法只有 HTTP、code、message 三欄）。 */
export const SD_RESPONSE_LEGACY_HEADER: readonly string[] = ["HTTP", "code", "message", "說明", "檢核位置", "前端提示位置"];
/** 規格說明底下的四節（依序）與各表的固定表頭（altHeaders＝仍接受的舊表頭）。 */
export const SD_SPEC_SECTIONS: readonly { name: string; header: readonly string[]; altHeaders?: readonly (readonly string[])[] }[] = [
  { name: "使用資料表", header: ["Table", "功能", "說明", "結構文件"] },
  { name: "前端功能與API對應表", header: ["前端功能", "觸發時機", "呼叫的 API", "成功時", "失敗時", "前端位置"] },
  { name: "共用方法清單", header: ["共用方法", "位置", "類型", "被誰使用", "說明"] },
  { name: "共用回應與錯誤碼", header: ["HTTP", "code", "message"], altHeaders: [SD_RESPONSE_LEGACY_HEADER] },
];
/** 共用方法清單的類型，對應 impl 重用檢查紀錄（reuse-record-check 的 REUSE_DECISIONS）可填的決定。 */
export const SD_TYPE_DECISIONS: Readonly<Record<string, readonly string[]>> = {
  重用既有: ["重用", "擴充既有"],
  新建共用: ["新建"],
  新建專用: ["新建"],
};
const REASON_REQUIRED_TYPES: readonly string[] = ["新建共用", "新建專用"];
const TOP_SECTIONS: readonly string[] = ["版本管控歷程", "目錄", "規格說明", "流程圖", "API說明"];
/** 舊版面（legacy）的 SD 沒有「流程圖」章節。 */
const LEGACY_TOP_SECTIONS: readonly string[] = TOP_SECTIONS.filter((n) => n !== "流程圖");
/** 其他檢查（高風險、並發、敏感資料、能力依賴等）要求寫在 SD 的章節，不算「系統層說明」，頂層允許出現（用字串避免與各檢查模組互相引用）。 */
const SYSTEM_REQUIRED_TOP_SECTIONS: readonly string[] = ["上線與回滾", "失敗模式", "資源上限", "日誌事件", "稽核事件", "並發與容量設計", "敏感資料處理", "依賴能力", "回滾演練", "API 落地清單", "重用與共用設計", "跨模組情境", "跨模組呼叫"];
export const FLOW_IMAGE_FILE = "flow.png";
export const FLOW_SOURCE_FILE = "flow.mmd";
const FLOW_STALE_TOLERANCE_MS = 1000;
/** 不確定寫法（SD 的每一項都要寫定案）。 */
export const UNCERTAIN_TERMS: readonly string[] = ["選用", "視情況", "可能", "或許", "也許", "酌情", "視需要", "必要時", "看情況", "待定", "暫定", "TBD"];
/** 內部過程檔名，不可出現在正式交付物。 */
export const SD_INTERNAL_FILES: readonly string[] = SD_INTERNAL_TERMS;
const WORD_RES = [...UNCERTAIN_TERMS.map((t) => ({ t, re: termRe(t), kind: "不確定寫法" })), ...SD_INTERNAL_FILES.map((t) => ({ t, re: termRe(t), kind: "內部檔名" }))];
const LINK_RE = /\[[^\]]*\]\(([^)\s]+)\)/;
const TABLE_LINK_RE = /^TableSchema\/(\w+)\.md#(.+)$/;

const noSpace = (s: string): string => s.replace(/\s+/g, "");
const clean = (c: string): string => c.replace(/[`*]/g, "").trim();
const sameHeader = (h: readonly string[], want: readonly string[]): boolean => h.length === want.length && h.every((x, i) => noSpace(clean(x)) === noSpace(want[i]));
const shorten = (t: string): string => (t.trim().length <= 40 ? t.trim() : `${t.trim().slice(0, 39)}…`);

function checkBasicInfo(text: string): string[] {
  const firstH2 = listHeadings(text).find((h) => h.level === 2);
  const head = text.split(/\r\n|\r|\n/).slice(0, firstH2 ? firstH2.line - 1 : undefined).join("\n");
  const table = parseTable(head);
  if (table === null) return [`${SD_FILE_NAME} 開頭缺少程式基本資料表（${SD_BASIC_ITEMS.join("、")}）`];
  const cells = [table.header, ...table.rows].flat().map(clean);
  const missing = SD_BASIC_ITEMS.filter((i) => !cells.includes(i));
  const out = missing.length > 0 ? [`${SD_FILE_NAME} 程式基本資料表缺少項目：${missing.join("、")}`] : [];
  const valueOf = (item: string): string => {
    const all = [table.header, ...table.rows];
    for (const r of all) {
      const i = r.map(clean).indexOf(item);
      if (i >= 0 && i % 2 === 0) return clean(r[i + 1] ?? "");
    }
    return "";
  };
  for (const item of ["程式代號", "程式名稱"]) if (cells.includes(item) && valueOf(item) === "") out.push(`${SD_FILE_NAME} 程式基本資料表的「${item}」沒有填`);
  return out;
}

function checkTopOrder(text: string, legacy: boolean): string[] {
  const heads = listHeadings(text).filter((h) => h.level === 2);
  const out: string[] = [];
  let last = 0;
  const names = legacy && !heads.some((h) => headingMatches(noSpace(h.title), "流程圖")) ? LEGACY_TOP_SECTIONS : TOP_SECTIONS;
  for (const name of names) {
    const h = heads.find((x) => headingMatches(noSpace(x.title), name));
    if (!h) out.push(`${SD_FILE_NAME} 缺少必備章節「## ${name}」（順序：基本資料表→${names.join("→")}）`);
    else if (h.line < last) out.push(`${SD_FILE_NAME} 章節「${name}」順序不對，要依序是：${names.join("→")}`);
    else last = h.line;
  }
  const toc = extractSection(text, "目錄");
  if (toc !== null && toc.trim() === "") out.push(`${SD_FILE_NAME}「目錄」是空的`);
  else if (toc !== null && !legacy) out.push(...checkTocLinks(text, toc));
  if (!legacy) out.push(...checkExtraTopSections(heads));
  return out;
}

/** 錨點／標題的寬鬆比對鍵：解碼、轉小寫，只留文字與數字（中日韓文字視為文字），空白、標點、半形點、括號一律忽略。 */
export function anchorKey(s: string): string {
  let t = s.trim();
  try {
    t = decodeURIComponent(t);
  } catch {
    // 保留原字串
  }
  return t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

const TOC_ANCHOR_RE = /\[[^\]]*\]\(\s*#([^)\s]*)\s*\)/g;

/** 目錄每個項目都要是 `[文字](#錨點)` 連結，且錨點對得到文件內的標題（含編號與不含編號的標題文字都算，GFM 重複標題的 -1 後綴也容忍）。 */
function checkTocLinks(text: string, toc: string): string[] {
  const keys = new Set<string>();
  for (const h of listHeadings(text)) {
    keys.add(anchorKey(h.title));
    keys.add(anchorKey(stripHeadingNumber(h.title)));
  }
  const out: string[] = [];
  for (const raw of toc.split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    const label = shorten(line.replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"));
    const anchors = [...line.matchAll(TOC_ANCHOR_RE)].map((m) => m[1]);
    if (anchors.length === 0) {
      out.push(`${SD_FILE_NAME}「目錄」的項目「${label}」沒有連結，每個項目都要寫成 [標題](#錨點)，例如 [規格說明](#規格說明)、[1. 使用資料表](#1-使用資料表)`);
      continue;
    }
    for (const a of anchors) {
      const k = anchorKey(a);
      const base = k.replace(/\d+$/, "");
      if (k === "" || !(keys.has(k) || (base !== "" && base !== k && keys.has(base) && /-\d+$/.test(a)))) {
        out.push(`${SD_FILE_NAME}「目錄」項目「${label}」的連結 #${a} 找不到對應的標題（錨點要與文件內標題文字一致，中文直接用標題文字，小節編號寫成 #1-使用資料表）`);
      }
    }
  }
  return out;
}

/** 頂層（##）只允許固定五個章節；系統層說明改放專案層文件 system-design.md。 */
function checkExtraTopSections(heads: { title: string }[]): string[] {
  const allowed = [...TOP_SECTIONS, ...SYSTEM_REQUIRED_TOP_SECTIONS];
  return heads
    .filter((h) => !allowed.some((n) => headingMatches(noSpace(h.title), noSpace(n))))
    .map((h) => `${SD_FILE_NAME} 出現不允許的頂層章節「## ${h.title}」：頂層只能有 ${TOP_SECTIONS.join("、")}（另可有高風險等檢查要求的章節：${SYSTEM_REQUIRED_TOP_SECTIONS.join("、")}）。系統層說明（新服務／模組設計、建置與閘道設定、部署與金鑰檔、初始化 SQL、測試策略、風險與限制）不要寫在 SD，請寫到專案層文件 system-design.md（work_item action=project_doc_write filename=system-design.md section="<功能或服務名稱>"），SD 內最多用一句話加連結指向它`);
}

/** 規格說明底下四節的內容（依 SD_SPEC_SECTIONS 順序）；缺的節回 null，並回報缺節與順序問題。 */
function specSections(text: string, out: string[]): (string | null)[] {
  const heads = listHeadings(text);
  const start = heads.findIndex((h) => h.level === 2 && headingMatches(noSpace(h.title), "規格說明"));
  const lines = text.split(/\r\n|\r|\n/);
  const endH2 = start < 0 ? undefined : heads.slice(start + 1).find((h) => h.level <= 2);
  const subs = start < 0 ? [] : heads.filter((h) => h.level === 3 && h.line > heads[start].line && (!endH2 || h.line < endH2.line));
  let last = 0;
  return SD_SPEC_SECTIONS.map((s) => {
    const i = subs.findIndex((h) => headingMatches(noSpace(h.title), s.name));
    if (i < 0) {
      if (start >= 0) out.push(`${SD_FILE_NAME} 「規格說明」缺少「### ${s.name}」（順序：${SD_SPEC_SECTIONS.map((x) => x.name).join("→")}）`);
      return null;
    }
    if (subs[i].line < last) out.push(`${SD_FILE_NAME}「${s.name}」順序不對，規格說明底下要依序是：${SD_SPEC_SECTIONS.map((x) => x.name).join("→")}`);
    last = subs[i].line;
    const next = subs[i + 1]?.line ?? endH2?.line ?? lines.length + 1;
    return lines.slice(subs[i].line, next - 1).join("\n");
  });
}

function sectionTable(body: string, idx: number, out: string[], allowEmpty: boolean): { rows: string[][]; cols: number } | null {
  const { name, header, altHeaders } = SD_SPEC_SECTIONS[idx];
  const table = parseTable(body);
  if (table === null || ![header, ...(altHeaders ?? [])].some((h) => sameHeader(table.header, h))) {
    out.push(`${SD_FILE_NAME}「${name}」必須是表格，表頭固定為：${header.join("｜")}（範例：| ${header.join(" | ")} |）；可用 work_item action=template template=sd 取範本`);
    return null;
  }
  if (table.rows.length === 0 && !allowEmpty) out.push(`${SD_FILE_NAME}「${name}」至少要有一列`);
  return { rows: table.rows, cols: table.header.length };
}

export function hasTableSchemas(dir: string): boolean {
  try {
    return readdirSync(path.join(dir, TABLE_SCHEMA_DIR)).some((f) => f.endsWith(".md"));
  } catch {
    return false;
  }
}

function checkTables(rows: string[][], dir: string | undefined, out: string[]): void {
  rows.forEach((r, i) => {
    const w = `${SD_FILE_NAME}「使用資料表」第 ${i + 1} 列`;
    const name = clean(r[0] ?? "");
    const target = LINK_RE.exec(r[3] ?? "")?.[1]?.replace(/^\.\//, "");
    const m = target ? TABLE_LINK_RE.exec(target) : null;
    if (name === "") out.push(`${w}的 Table 空白`);
    else if (!target) out.push(`${w}（${name}）的結構文件要用相對路徑連結連到 ${TABLE_SCHEMA_DIR}/<文件>.md#${name}（只放連結，不放欄位）`);
    else if (!m) out.push(`${w}（${name}）的連結 ${target} 格式不對，必須是 ${TABLE_SCHEMA_DIR}/<文件>.md#${name}（錨點＝表名，對應文件內「## 資料表：${name}」小節）`);
    else if (m[2].toLowerCase() !== name.toLowerCase()) out.push(`${w}（${name}）的連結錨點 #${m[2]} 必須是 #${name}`);
    else if (dir) checkTableLink(dir, m[1], name, `${w}（${name}）`, out);
  });
}

function checkTableLink(dir: string, file: string, name: string, w: string, out: string[]): void {
  const full = path.join(dir, TABLE_SCHEMA_DIR, `${file}.md`);
  if (!existsSync(full)) out.push(`${w}連到的 ${TABLE_SCHEMA_DIR}/${file}.md 不存在於工作項目的 ${TABLE_SCHEMA_DIR}/`);
  else if (!hasTableSection(readFileSync(full, "utf-8"), name)) out.push(`${w}連到的 ${TABLE_SCHEMA_DIR}/${file}.md 沒有「## 資料表：${name}」小節`);
}

function checkCommon(rows: string[][], out: string[]): Set<string> {
  const known = new Set<string>();
  rows.forEach((r, i) => {
    const w = `${SD_FILE_NAME}「共用方法清單」第 ${i + 1} 列`;
    const [method, loc, type, , note] = r.map(clean);
    splitCommonMethods(method ?? "").forEach((n) => known.add(n));
    if (!method) out.push(`${w}的共用方法空白`);
    if (!loc || !/[/\\]|\.[A-Za-z0-9]+$/.test(loc)) out.push(`${w}的位置要寫檔案路徑`);
    if (!Object.prototype.hasOwnProperty.call(SD_TYPE_DECISIONS, type ?? "")) out.push(`${w}的類型「${type ?? ""}」不合法（只能是：${Object.keys(SD_TYPE_DECISIONS).join("、")}）`);
    else if (REASON_REQUIRED_TYPES.includes(type) && !note) out.push(`${w}類型為「${type}」，說明必填（寫明用途；新建專用要寫為什麼無法共用）`);
  });
  return known;
}

/** cols＝表頭欄數：三欄是標準寫法；六欄（舊寫法）才逐列檢查「檢核位置」「前端提示位置」。 */
function checkResponses(rows: string[][], cols: number, out: string[]): void {
  rows.forEach((r, i) => {
    const w = `${SD_FILE_NAME}「共用回應與錯誤碼」第 ${i + 1} 列`;
    if (!/^\d{3}$/.test(clean(r[0] ?? ""))) out.push(`${w}的 HTTP 要是三位數字`);
    if (!clean(r[1] ?? "") || !clean(r[2] ?? "")) out.push(`${w}的 code 與 message 都要填`);
    if (cols < SD_RESPONSE_LEGACY_HEADER.length) return;
    if (!clean(r[4] ?? "")) out.push(`${w}的「檢核位置」沒有填（前端即時檢核或僅後端）`);
    if (!clean(r[5] ?? "")) out.push(`${w}的「前端提示位置」沒有填`);
  });
}

/** 共用回應與錯誤碼被空行切成多段：第二段起沒有表頭的表格列，markdown 閱讀器會把它們擠成一行亂碼。 */
function checkResponseTableSplit(body: string, out: string[]): void {
  let block: string[] = [];
  const blocks: string[][] = [];
  eachLine(body, (line) => {
    if (line.trim().startsWith("|")) block.push(line);
    else if (block.length > 0) {
      blocks.push(block);
      block = [];
    }
  });
  if (block.length > 0) blocks.push(block);
  blocks.slice(1).forEach((b) => {
    if (parseTable(b.join("\n")) === null) {
      out.push(`${SD_FILE_NAME}「共用回應與錯誤碼」的表格被空行切斷：「${shorten(b[0])}」等 ${b.length} 列沒有表頭（markdown 閱讀器會把它們擠成一行亂碼）。整張表要連續不空行，所有列接在同一個表頭底下；下游服務內部錯誤碼等系統層內容不屬於這張表`);
    }
  });
}

function checkWording(text: string): string[] {
  const out: string[] = [];
  const tableHeaders = (line: string): boolean => line.trim().startsWith("|") && /\bPK\b/.test(line) && /欄位/.test(line);
  eachLine(text, (line, no) => {
    for (const w of WORD_RES) if (w.re.test(line)) out.push(`${SD_FILE_NAME} 第 ${no} 行出現${w.kind}「${w.t}」：${shorten(line)}`);
    for (const m of META_SENTENCES) if (m.re.test(line)) out.push(`${SD_FILE_NAME} 第 ${no} 行有後設句（${m.label}），不寫說明本文件用途的句子：${shorten(line)}`);
    if (tableHeaders(line) || /CREATE\s+TABLE/i.test(line)) out.push(`${SD_FILE_NAME} 第 ${no} 行是資料表欄位定義，欄位只放資料表結構文件，SD 只放連結：${shorten(line)}`);
  });
  return out;
}

/** 「## 流程圖」：只要求 flow.png 的圖片引用（不放 mermaid），圖片之外的文字說明允許但不強制；帶 workItemDir 時 flow.png 要存在、是有效 PNG，且不比來源 flow.mmd 舊。舊版面（legacy）沒有此章節時略過。 */
function checkFlowSection(text: string, workItemDir: string | undefined, legacy: boolean): string[] {
  const body = extractSection(text, "流程圖");
  if (body === null) return [];
  const out: string[] = [];
  const refs = [...body.matchAll(IMAGE_RE)].map((m) => m[1].replace(/^\.\//, ""));
  if (!refs.includes(FLOW_IMAGE_FILE)) out.push(`${SD_FILE_NAME}「流程圖」要用圖片引用轉出的流程圖：![流程圖](${FLOW_IMAGE_FILE})`);
  if (workItemDir !== undefined && refs.includes(FLOW_IMAGE_FILE)) {
    const png = path.join(workItemDir, FLOW_IMAGE_FILE);
    const src = path.join(workItemDir, FLOW_SOURCE_FILE);
    if (!isPng(png)) out.push(`${SD_FILE_NAME}「流程圖」引用的 ${FLOW_IMAGE_FILE} 不存在或不是有效的 PNG（用 work_item render kind=mermaid src=${FLOW_SOURCE_FILE} out=${FLOW_IMAGE_FILE} 轉圖，或 attach destDir=flow）`);
    else if (existsSync(src) && statSync(png).mtimeMs + FLOW_STALE_TOLERANCE_MS < statSync(src).mtimeMs) out.push(`${SD_FILE_NAME}「流程圖」的 ${FLOW_IMAGE_FILE} 比來源 ${FLOW_SOURCE_FILE} 舊，來源改過後請重新轉圖`);
  }
  return legacy && out.length === 0 ? [] : out;
}

/** 前端功能與 API 對應表「成功時」「失敗時」每格字數上限（空白與「—」不受限）。 */
export const MAX_FRONTEND_RESULT_CHARS = 60;
const FRONTEND_RESULT_COLUMNS: readonly [number, string][] = [[3, "成功時"], [4, "失敗時"]];

/** 「成功時」「失敗時」要一句話、結果導向：只寫前端拿到結果後做什麼，畫面細節由 SA 與 API 說明承載。 */
export function checkFrontendResultBrevity(rows: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  rows.forEach((row, i) => {
    for (const [col, name] of FRONTEND_RESULT_COLUMNS) {
      const len = [...(row[col] ?? "").replace(/[`*_]/g, "").trim()].length;
      if (len > MAX_FRONTEND_RESULT_CHARS) out.push(`${SD_FILE_NAME}「前端功能與 API 對應表」第 ${i + 1} 列「${name}」共 ${len} 字，超過 ${MAX_FRONTEND_RESULT_CHARS} 字上限：請寫成一句話、結果導向（前端拿到結果後做什麼），畫面細節由 SA 與 API 說明承載`);
    }
  });
  return out;
}

/** 檢查 03-sd.md 全文是否符合 SD 新標準；workItemDir 有帶才檢查 TableSchema 檔案與流程圖圖片是否存在。legacy＝舊版面工作項目（沒有「流程圖」章節也接受）。 */
export function checkSdStructure(text: string, workItemDir?: string, projectDir?: string | null, opts: { legacy?: boolean; versionRow?: VersionRowContext } = {}): string[] {
  const legacy = opts.legacy === true;
  const out = [...checkBasicInfo(text), ...checkVersionHistory(text, SD_FILE_NAME), ...checkVersionRowRules(text, SD_FILE_NAME, opts.versionRow),...checkTopOrder(text, legacy), ...checkFlowSection(text, workItemDir, legacy)];
  const secs = specSections(text, out);
  // 沒有動資料庫的工作項目（TableSchema/ 內沒有任何結構文件）：使用資料表可以沒有資料列，表頭仍要在
  const noDb = workItemDir !== undefined && !hasTableSchemas(workItemDir);
  const tables = secs.map((b, i) => (b === null ? null : sectionTable(b, i, out, i === 0 && noDb)));
  const rows = tables.map((t) => t?.rows ?? null);
  if (rows[0]) checkTables(rows[0], workItemDir, out);
  if (rows[1] && !legacy) out.push(...checkFrontendResultBrevity(rows[1]));
  const known = rows[2] ? checkCommon(rows[2], out) : new Set<string>();
  if (tables[3]) checkResponses(tables[3].rows, tables[3].cols, out);
  if (secs[3] !== null) checkResponseTableSplit(secs[3], out);
  const apis = parseSdApis(text);
  if (apis) out.push(...checkSdApis(apis, known, SD_FILE_NAME));
  // 事實核對（重用既有的檔案與方法、INPUT 對應 DB 欄位）需要專案目錄；沒有就略過
  if (projectDir) {
    if (rows[2]) out.push(...checkReuseExistingRows(rows[2], projectDir, SD_FILE_NAME));
    if (apis && workItemDir !== undefined) out.push(...checkInputDbColumns(apis, workItemDir, projectDir, SD_FILE_NAME));
  }
  return [...out, ...checkWording(text)];
}
