// 模組必備能力（批次 1M 補強）：模組地圖每個模組底下「### 能力」列出必備能力與狀態；功能的 SA 宣告「本功能完成哪項能力」，
// 依賴方的 SD 宣告「依賴哪項能力」（不是整個模組）；最終驗收通過後宣告完成的能力自動標為已完成，模組所有能力都完成才算已完成。
// 純文字函式，不讀檔案。格式：SA「## 完成的能力」、SD「## 依賴能力」，每行「- 模組.能力」（後面可接「：說明」）。
import { CAPABILITY_STATUSES, type ModuleEntry } from "./module-map.js";
import { extractSection } from "./workflow/reuse-record-check.js";

export const SA_CAPABILITY_SECTION = "完成的能力";
export const SD_CAPABILITY_SECTION = "依賴能力";
const COMPLETED = "已完成";

export interface CapabilityRef {
  module: string;
  capability: string;
  line: string;
}

/** 解析某一節裡每行「- 模組.能力」；沒有這一節回空陣列。模組名稱取第一個「.」之前，能力名稱到「：」或行尾。 */
export function parseCapabilityRefs(text: string, section: string): CapabilityRef[] {
  const body = extractSection(text, section);
  if (body === null) return [];
  const out: CapabilityRef[] = [];
  for (const raw of body.split(/\r\n|\r|\n/)) {
    const m = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw);
    if (!m) continue;
    const bare = m[1].replace(/[`*]/g, "").trim();
    const dot = bare.indexOf(".");
    if (dot <= 0) {
      out.push({ module: bare, capability: "", line: bare });
      continue;
    }
    out.push({ module: bare.slice(0, dot).trim(), capability: bare.slice(dot + 1).split(/[：:]/)[0].trim(), line: bare });
  }
  return out;
}

/** 寫入模組地圖時的警告：能力狀態不合法、同一模組能力重複。 */
export function capabilityProblems(mods: readonly ModuleEntry[]): string[] {
  const out: string[] = [];
  for (const m of mods) {
    const seen = new Set<string>();
    for (const c of m.capabilities) {
      if (c.rawStatus !== undefined) out.push(`模組「${m.name}」的能力「${c.name}」狀態「${c.rawStatus}」不合法，要寫 ${CAPABILITY_STATUSES.join("／")} 其中之一`);
      if (seen.has(c.name)) out.push(`模組「${m.name}」的能力「${c.name}」重複列出`);
      seen.add(c.name);
    }
  }
  return out;
}

function lookup(mods: readonly ModuleEntry[], ref: CapabilityRef): { ok: true; status: string } | { ok: false; reason: string } {
  if (ref.capability === "") return { ok: false, reason: `「${ref.line}」格式不對，要寫「模組.能力」` };
  const mod = mods.find((m) => m.name === ref.module);
  if (!mod) return { ok: false, reason: `模組「${ref.module}」不在模組地圖` };
  const cap = mod.capabilities.find((c) => c.name === ref.capability);
  if (!cap) return { ok: false, reason: `模組「${ref.module}」沒有列出能力「${ref.capability}」（先在模組地圖該模組的「### 能力」登記）` };
  return { ok: true, status: cap.status };
}

/** SA 交件：宣告完成的能力要存在於地圖，且屬於本工作項目宣告的模組（只能完成自己模組的能力）。 */
export function checkSaCapabilities(mods: readonly ModuleEntry[], refs: readonly CapabilityRef[], declaredModules: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of refs) {
    const found = lookup(mods, r);
    if (!found.ok) out.push(`「## ${SA_CAPABILITY_SECTION}」${found.reason}`);
    else if (!declaredModules.includes(r.module)) out.push(`「## ${SA_CAPABILITY_SECTION}」的「${r.module}.${r.capability}」不屬於本工作項目宣告的模組（${declaredModules.join("、") || "無"}），只能宣告完成自己模組的能力`);
  }
  return out;
}

/** SD 確認時依賴的能力還沒完成（狀態不是已完成），或根本不在地圖。 */
export function unfinishedCapabilityDependencies(mods: readonly ModuleEntry[], refs: readonly CapabilityRef[]): string[] {
  const out: string[] = [];
  for (const r of refs) {
    const found = lookup(mods, r);
    if (!found.ok) out.push(`依賴的能力：${found.reason}`);
    else if (found.status !== COMPLETED) out.push(`依賴的能力「${r.module}.${r.capability}」未完成（狀態：${found.status}），不能進入實作`);
  }
  return out;
}

/**
 * 最終驗收通過後把宣告完成的能力標為已完成；模組所有能力都完成，且模組有「狀態」行時把它改成已完成。
 * 其他行逐字不動，換行風格不變；找不到的能力列在 missing，不影響其他。
 */
export function markCapabilitiesDone(mapText: string, refs: readonly CapabilityRef[]): { text: string; marked: CapabilityRef[]; missing: CapabilityRef[] } {
  const crlf = mapText.includes("\r\n");
  const lines = mapText.replace(/\r\n/g, "\n").split("\n");
  const marked: CapabilityRef[] = [];
  const missing: CapabilityRef[] = [];
  const touched = new Set<string>();
  for (const ref of refs) {
    const mod = findModuleRange(lines, ref.module);
    const at = mod ? findCapabilityLine(lines, mod, ref.capability) : -1;
    if (at < 0) {
      missing.push(ref);
      continue;
    }
    const parts = lines[at].split(/([｜|])/);
    const statusIdx = parts.findIndex((p, i) => i > 0 && /^\s*狀態\s*[:：]/.test(p));
    if (statusIdx >= 0) parts[statusIdx] = "狀態：已完成";
    else parts.push("｜", "狀態：已完成");
    lines[at] = parts.join("");
    marked.push(ref);
    touched.add(ref.module);
  }
  for (const name of touched) {
    const mod = findModuleRange(lines, name);
    if (!mod) continue;
    const caps = capabilityLineIndexes(lines, mod);
    const allDone = caps.length > 0 && caps.every((i) => /狀態\s*[:：]\s*已完成/.test(lines[i]));
    const statusAt = lines.findIndex((l, i) => i > mod.start && i < mod.end && /^\s*[-*+]\s*狀態\s*[:：]/.test(l));
    if (allDone && statusAt >= 0) lines[statusAt] = "- 狀態：已完成";
  }
  const text = lines.join("\n");
  return { text: crlf ? text.replace(/\n/g, "\r\n") : text, marked, missing };
}

interface Range {
  start: number;
  end: number;
}

function findModuleRange(lines: readonly string[], name: string): Range | null {
  const start = lines.findIndex((l) => /^##\s+/.test(l) && l.replace(/^##\s+/, "").trim() === `模組：${name}`);
  if (start < 0) return null;
  const next = lines.findIndex((l, i) => i > start && /^##\s+/.test(l));
  return { start, end: next < 0 ? lines.length : next };
}

/** 模組範圍內「### 能力」底下的清單行索引。 */
function capabilityLineIndexes(lines: readonly string[], mod: Range): number[] {
  const out: number[] = [];
  let inCap = false;
  for (let i = mod.start + 1; i < mod.end; i++) {
    const heading = /^#{3,6}\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (heading) {
      inCap = heading[1].replace(/[`*_\s]/g, "") === "能力";
      continue;
    }
    if (inCap && /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(lines[i])) out.push(i);
  }
  return out;
}

function findCapabilityLine(lines: readonly string[], mod: Range, capability: string): number {
  return capabilityLineIndexes(lines, mod).find((i) => lines[i].replace(/^\s*(?:[-*+]|\d+[.)])\s*/, "").split(/[｜|]/)[0].replace(/[`*]/g, "").trim() === capability) ?? -1;
}
