// 跨模組請求登記（專案層文件 cross-module-requests.md，批次 1M）：一個功能需要別的模組改介面或補功能時，登記在這裡，由對象模組的負責人處理。純文字，不讀檔案。
// 格式：每行「- 工作項目編號｜對象模組｜內容｜狀態：待受理／已受理／已完成／已撤回／已拒絕」；不是這個開頭的行（說明、備註）一律略過。
export const CROSS_REQUESTS_FILE = "cross-module-requests.md";
export const REQUEST_STATUSES = ["待受理", "已受理", "已完成", "已撤回", "已拒絕"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export interface CrossRequest {
  workItemId: string;
  module: string;
  content: string;
  status: RequestStatus | undefined;
  /** 有寫狀態欄位但不是合法值時的原文。 */
  rawStatus: string | undefined;
}

const isStatus = (s: string): s is RequestStatus => (REQUEST_STATUSES as readonly string[]).includes(s);

export function parseCrossRequests(text: string): CrossRequest[] {
  const out: CrossRequest[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const m = /^\s*[-*+]\s+(wi-\d{8}-\d+)\s*(?:[｜|](.*))?$/.exec(raw);
    if (!m) continue;
    const parts = (m[2] ?? "").split(/[｜|]/).map((p) => p.replace(/[`*]/g, "").trim());
    const statusField = parts.slice(2).map((p) => /^狀態\s*[:：]\s*(.*)$/.exec(p)?.[1]?.trim()).find((v) => v !== undefined);
    out.push({ workItemId: m[1], module: parts[0] ?? "", content: parts[1] ?? "", status: statusField !== undefined && isStatus(statusField) ? statusField : undefined, rawStatus: statusField !== undefined && !isStatus(statusField) ? statusField : undefined });
  }
  return out;
}

/** 寫入時警告：缺對象模組或內容、狀態缺或不合法、對象模組不在模組地圖（moduleNames 沒給＝沒有地圖，不檢查這項）。 */
export function crossRequestProblems(items: readonly CrossRequest[], moduleNames: readonly string[] | undefined): string[] {
  const known = moduleNames ? new Set(moduleNames) : undefined;
  return items.flatMap((r) => {
    const tag = `跨模組請求 ${r.workItemId}`;
    if (!r.module || !r.content) return [`${tag} 缺對象模組或內容（寫「- ${r.workItemId}｜對象模組｜內容｜狀態：待受理」）`];
    if (r.rawStatus !== undefined) return [`${tag} 的狀態「${r.rawStatus}」不合法，要寫 ${REQUEST_STATUSES.join("／")} 其中之一`];
    if (r.status === undefined) return [`${tag} 缺狀態（寫「狀態：${REQUEST_STATUSES[0]}」）`];
    if (known && !known.has(r.module)) return [`${tag} 的對象模組「${r.module}」不在模組地圖`];
    return [];
  });
}

/** 某個工作項目相關的請求：incoming＝別人對我宣告的模組、狀態待受理；outgoing＝我提的、還沒結案（待受理、已受理）。 */
export function requestsFor(items: readonly CrossRequest[], selfId: string, myModules: readonly string[]): { incoming: CrossRequest[]; outgoing: CrossRequest[] } {
  const mine = new Set(myModules);
  return {
    incoming: items.filter((r) => r.workItemId !== selfId && r.status === "待受理" && mine.has(r.module)),
    outgoing: items.filter((r) => r.workItemId === selfId && (r.status === "待受理" || r.status === "已受理" || r.status === "已拒絕")),
  };
}

const requestKey = (r: Pick<CrossRequest, "workItemId" | "module" | "content">): string => `${r.workItemId}｜${r.module}｜${r.content}`;

/** 需要對象模組負責人本人確認的狀態轉換：新狀態是「已受理」或「已拒絕」，且與寫入前（同一筆請求）的狀態不同。 */
export const OWNER_DECIDED_STATUSES: readonly RequestStatus[] = ["已受理", "已拒絕"];

export interface RequestDecision {
  request: CrossRequest;
  from: RequestStatus | undefined;
  to: RequestStatus;
}

/** 比對寫入前後的請求清單，列出新增或改變為「已受理」「已拒絕」的請求（同一筆請求以「工作項目｜對象模組｜內容」認定）。 */
export function requestDecisions(before: string, after: string): RequestDecision[] {
  const prev = new Map(parseCrossRequests(before).map((r) => [requestKey(r), r.status]));
  return parseCrossRequests(after)
    .filter((r): r is CrossRequest & { status: RequestStatus } => r.status !== undefined && OWNER_DECIDED_STATUSES.includes(r.status))
    .filter((r) => prev.get(requestKey(r)) !== r.status)
    .map((r) => ({ request: r, from: prev.get(requestKey(r)), to: r.status }));
}

/** 提出方工作項目放棄時，把它還沒結案（待受理、已受理）的請求自動改成「已撤回」；回傳新內容與被撤回的請求。其他行逐字不動。 */
export function withdrawRequestsOf(text: string, workItemId: string): { text: string; withdrawn: CrossRequest[] } {
  const withdrawn: CrossRequest[] = [];
  const lines = text.split(/(\r\n|\r|\n)/);
  const out = lines.map((line) => {
    const m = /^\s*[-*+]\s+(wi-\d{8}-\d+)\s*(?:[｜|]|$)/.exec(line);
    if (!m || m[1] !== workItemId) return line;
    const req = parseCrossRequests(line)[0];
    if (!req || (req.status !== "待受理" && req.status !== "已受理")) return line;
    withdrawn.push(req);
    return line.replace(/(狀態\s*[:：]\s*)(待受理|已受理)/, "$1已撤回");
  });
  return { text: out.join(""), withdrawn };
}
