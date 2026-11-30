// SD 失敗模式表與模組地圖介面執行條件的一致性警告（批次 2-f，2M-d 第 3 項）。純文字，只警告、不擋交件。
// 對應方式：SD「### API 標題」與模組地圖介面名稱相同，或寫成「模組.介面」才比對；對不上的 API 略過。
// 比對：逾時秒數（換算毫秒後相同）、冪等「是」時 SD 重複請求不可寫不適用、速率限制值要出現在 SD「資源上限」。
import { parseModuleMap } from "../module-map.js";
import { FAILURE_SCENARIOS, RESOURCE_SECTION, parseFailureModes } from "./sd-failure-mode-check.js";
import { extractSection } from "./reuse-record-check.js";
import { parseApiRequirements } from "./traceability-check.js";

const noSpace = (s: string): string => s.replace(/\s+/g, "");
const scenarioOf = (name: string): RegExp => FAILURE_SCENARIOS.find((s) => s.name === name)?.match ?? /$^/;
const UNIT_MS: Readonly<Record<string, number>> = { ms: 1, 毫秒: 1, s: 1000, sec: 1000, 秒: 1000, 分鐘: 60000, 分: 60000, m: 60000, min: 60000 };

/** 文字中所有的時間長度（換算成毫秒）。 */
export function durationsMs(text: string): number[] {
  return [...text.matchAll(/(\d+(?:\.\d+)?)\s*(毫秒|ms|分鐘|min|秒|sec|分|s|m)(?![A-Za-z])/gi)].map((m) => Math.round(Number(m[1]) * (UNIT_MS[m[2].toLowerCase()] ?? 0)));
}

const condition = (summary: string, label: string): string | undefined => new RegExp(`${label}\\s*[:：]\\s*([^；｜|]+)`).exec(summary)?.[1].replace(/[`*]/g, "").trim();

export function interfaceConsistencyWarnings(sdText: string, mapText: string): string[] {
  const mods = parseModuleMap(mapText);
  if (mods.length === 0) return [];
  const rows = parseFailureModes(sdText);
  const resource = noSpace(extractSection(sdText, RESOURCE_SECTION) ?? "");
  const out: string[] = [];
  for (const api of parseApiRequirements(sdText).map((a) => a.title.trim())) {
    const found = mods.flatMap((m) => m.interfaces.map((i) => ({ mod: m.name, i }))).find((x) => noSpace(api) === noSpace(x.i.name) || noSpace(api) === noSpace(`${x.mod}.${x.i.name}`));
    if (!found) continue;
    const mine = rows.filter((r) => noSpace(r.api) === noSpace(api));
    const where = `API「${api}」（模組地圖 ${found.mod}.${found.i.name}）`;
    const timeout = condition(found.i.summary, "逾時");
    const want = timeout ? durationsMs(timeout) : [];
    if (want.length > 0) {
      const handlings = mine.filter((r) => scenarioOf("逾時").test(r.scenario)).map((r) => r.handling);
      const have = handlings.flatMap(durationsMs);
      if (!want.some((w) => have.includes(w))) out.push(`${where}的逾時，模組地圖寫 ${timeout}，SD 失敗模式表的逾時處理沒有寫出相同的時間（${handlings.length === 0 ? "沒有逾時那一列" : `SD 寫「${handlings[0].slice(0, 30)}」`}）；請兩邊對齊`);
    }
    if (condition(found.i.summary, "冪等")?.startsWith("是") && mine.some((r) => scenarioOf("重複請求").test(r.scenario) && r.handling.startsWith("不適用"))) out.push(`${where}在模組地圖寫冪等：是，但 SD 失敗模式表的重複請求寫了「不適用」；請寫出怎麼做到冪等`);
    const limit = condition(found.i.summary, "(?:速率限制|限流)");
    if (limit && !resource.includes(noSpace(limit))) out.push(`${where}的速率限制，模組地圖寫 ${limit}，SD「${RESOURCE_SECTION}」表沒有出現相同的值；請兩邊對齊`);
  }
  return out;
}
