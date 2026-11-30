// 系統 BPMN（專案層 system-bpmn.bpmn）的結構檢查（批次 1b-c）：用 bpmn-moddle 解析，回傳違規逐項說明（空陣列＝合格）。
// 只檢查結構（起點終點、閘道條件、無死路、任務屬於泳道、訊息有發送者與接收者）；流程設計得好不好由架構師與使用者判斷。
// bpmn-moddle 主入口沒有附型別宣告，這裡只用到的部分自己宣告。

export interface ModdleNode {
  $type: string;
  id?: string;
  name?: string;
  [key: string]: unknown;
}
interface ModdleResult {
  rootElement: ModdleNode;
  warnings: Array<{ message?: string }>;
}
interface ModdleInstance {
  fromXML(xml: string): Promise<ModdleResult>;
}

const TASK_TYPES = ["bpmn:Task", "bpmn:UserTask", "bpmn:ServiceTask", "bpmn:SendTask", "bpmn:ReceiveTask", "bpmn:ManualTask", "bpmn:ScriptTask", "bpmn:BusinessRuleTask", "bpmn:SubProcess", "bpmn:CallActivity"];
const GATEWAY_TYPES = ["bpmn:ExclusiveGateway", "bpmn:InclusiveGateway", "bpmn:ParallelGateway", "bpmn:EventBasedGateway", "bpmn:ComplexGateway"];
const EVENT_TYPES = ["bpmn:StartEvent", "bpmn:EndEvent", "bpmn:IntermediateCatchEvent", "bpmn:IntermediateThrowEvent", "bpmn:BoundaryEvent"];
export const FLOW_NODE_TYPES = [...TASK_TYPES, ...GATEWAY_TYPES, ...EVENT_TYPES];
const CONDITIONAL_GATEWAYS = ["bpmn:ExclusiveGateway", "bpmn:InclusiveGateway"];

export const list = (v: unknown): ModdleNode[] => (Array.isArray(v) ? (v as ModdleNode[]) : []);
const label = (n: ModdleNode): string => (n.name && n.name.trim() !== "" ? `「${n.name.trim()}」` : `「${n.id ?? n.$type}」`);
export const refId = (v: unknown): string | undefined => (typeof v === "object" && v !== null ? (v as ModdleNode).id : typeof v === "string" ? v : undefined);

async function parse(xml: string): Promise<ModdleResult> {
  const mod = (await import("bpmn-moddle")) as unknown as { BpmnModdle: new () => ModdleInstance };
  return new mod.BpmnModdle().fromXML(xml);
}

/** 流程（含子流程）內的所有元素：本層的 flowElements 加上遞迴進子流程的。 */
function containers(root: ModdleNode): ModdleNode[] {
  const out: ModdleNode[] = [];
  const visit = (c: ModdleNode): void => {
    out.push(c);
    for (const e of list(c.flowElements)) if (e.$type === "bpmn:SubProcess") visit(e);
  };
  for (const p of list(root.rootElements).filter((e) => e.$type === "bpmn:Process")) visit(p);
  return out;
}

function flowProblems(c: ModdleNode): string[] {
  const where = `流程${label(c)}`;
  const elements = list(c.flowElements);
  const nodes = elements.filter((e) => FLOW_NODE_TYPES.includes(e.$type));
  const flows = elements.filter((e) => e.$type === "bpmn:SequenceFlow");
  const out: string[] = [];
  if (c.$type === "bpmn:Process") {
    if (!nodes.some((n) => n.$type === "bpmn:StartEvent")) out.push(`${where}沒有起點（bpmn:startEvent）`);
    if (!nodes.some((n) => n.$type === "bpmn:EndEvent")) out.push(`${where}沒有終點（bpmn:endEvent）`);
  }
  const outgoing = (n: ModdleNode): ModdleNode[] => flows.filter((f) => refId(f.sourceRef) === n.id);
  const incoming = (n: ModdleNode): ModdleNode[] => flows.filter((f) => refId(f.targetRef) === n.id);
  for (const n of nodes) {
    if (n.$type !== "bpmn:EndEvent" && outgoing(n).length === 0) out.push(`${where}的${label(n)}沒有出口（死路）：每個非終點的節點都要有連線接到下一步`);
    if (n.$type !== "bpmn:StartEvent" && n.$type !== "bpmn:BoundaryEvent" && incoming(n).length === 0) out.push(`${where}的${label(n)}沒有入口（孤兒）：沒有任何連線接到它`);
    if (CONDITIONAL_GATEWAYS.includes(n.$type) && outgoing(n).length > 1) {
      const defaultId = refId(n.default);
      const missing = outgoing(n).filter((f) => f.id !== defaultId && !f.conditionExpression && !(f.name && f.name.trim() !== ""));
      if (missing.length > 0) out.push(`${where}的閘道${label(n)}有分支沒有條件（${missing.map((f) => f.id ?? "?").join("、")}）：每條分支都要寫條件（conditionExpression 或連線名稱），或設為預設分支`);
    }
  }
  return out;
}

function laneProblems(root: ModdleNode, cs: readonly ModdleNode[]): string[] {
  const processes = cs.filter((c) => c.$type === "bpmn:Process");
  const lanesOf = (p: ModdleNode): ModdleNode[] => list(p.laneSets).flatMap((ls) => list(ls.lanes));
  if (processes.length > 0 && processes.every((p) => lanesOf(p).length === 0)) return ["整份 BPMN 沒有泳道（bpmn:laneSet）：系統 BPMN 是跨角色的流程，每個任務都要屬於某個角色的泳道"];
  void root;
  return processes.flatMap((p) => {
    const inLane = new Set(lanesOf(p).flatMap((l) => list(l.flowNodeRef).map((r) => refId(r))));
    const orphans = list(p.flowElements).filter((e) => TASK_TYPES.includes(e.$type) && !inLane.has(e.id));
    return orphans.length > 0 ? [`流程${label(p)}的任務${orphans.map(label).join("、")}不屬於任何泳道`] : [];
  });
}

/** 訊息：每個訊息要有發送者（發送任務、拋出訊息事件）與接收者（接收任務、捕捉訊息事件）；訊息事件／任務沒指到訊息也回報。 */
function messageProblems(root: ModdleNode, cs: readonly ModdleNode[]): string[] {
  const messages = list(root.rootElements).filter((e) => e.$type === "bpmn:Message");
  const senders = new Map<string, number>();
  const receivers = new Map<string, number>();
  const out: string[] = [];
  const bump = (m: Map<string, number>, id: string | undefined): void => {
    if (id) m.set(id, (m.get(id) ?? 0) + 1);
  };
  for (const c of cs) {
    for (const n of list(c.flowElements)) {
      const isSend = n.$type === "bpmn:SendTask";
      const isReceive = n.$type === "bpmn:ReceiveTask";
      const defs = list(n.eventDefinitions).filter((d) => d.$type === "bpmn:MessageEventDefinition");
      if (!isSend && !isReceive && defs.length === 0) continue;
      const throwing = isSend || n.$type === "bpmn:IntermediateThrowEvent" || n.$type === "bpmn:EndEvent";
      const ids = isSend || isReceive ? [refId(n.messageRef)] : defs.map((d) => refId(d.messageRef));
      if (ids.every((i) => i === undefined)) out.push(`訊息${isSend || isReceive ? "任務" : "事件"}${label(n)}沒有指到任何訊息（messageRef）`);
      for (const id of ids) bump(throwing ? senders : receivers, id);
    }
  }
  for (const m of messages) {
    if (!m.id) continue;
    if (!senders.has(m.id)) out.push(`訊息${label(m)}沒有發送者（要有發送任務或拋出訊息事件指到它）`);
    if (!receivers.has(m.id)) out.push(`訊息${label(m)}沒有接收者（要有接收任務或捕捉訊息事件指到它）`);
  }
  return out;
}

export async function checkBpmn(xml: string): Promise<string[]> {
  let parsed: ModdleResult;
  try {
    parsed = await parse(xml);
  } catch (e) {
    return [`BPMN 無法解析（不是合法的 BPMN 2.0 XML）：${(e instanceof Error ? e.message : String(e)).split("\n")[0]}`];
  }
  const root = parsed.rootElement;
  const cs = containers(root);
  if (!cs.some((c) => c.$type === "bpmn:Process")) return ["BPMN 裡沒有任何流程（bpmn:process）"];
  return [...parsed.warnings.map((w) => `BPMN 解析警告：${w.message ?? "未知"}`), ...cs.flatMap(flowProblems), ...laneProblems(root, cs), ...messageProblems(root, cs)];
}
